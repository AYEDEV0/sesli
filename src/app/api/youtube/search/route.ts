import { NextRequest, NextResponse } from "next/server";
import { YouTubeTrack } from "@/types/youtube";
import { parseISO8601Duration, formatDuration } from "@/lib/youtube";
import { kvGet, kvSet } from "@/lib/kv";

export const dynamic = "force-dynamic";

// Bellek içi arama önbelleği (10 dakika TTL)
const searchCache = new Map<string, { timestamp: number; tracks: YouTubeTrack[] }>();
const CACHE_TTL_MS = 10 * 60 * 1000;
const KV_SEARCH_TTL_SEC = 6 * 60 * 60; // 6 saat Upstash Redis önbelleği
const YT_QUOTA_COOLDOWN_MS = 15 * 60 * 1000; // 429/403 sonrası 15 dk bekleme

let ytApiQuotaCooldownUntil = 0;

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

/**
 * "3:56" veya "1:04:20" biçimindeki süre metnini milisaniyeye çevirir.
 */
function parseDurationText(durationText?: string): number {
  if (!durationText) return 200000;
  const parts = durationText
    .trim()
    .split(":")
    .map((p) => parseInt(p, 10));
  if (parts.some((n) => Number.isNaN(n))) return 200000;

  let seconds = 0;
  if (parts.length === 3) {
    seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
  } else if (parts.length === 2) {
    seconds = parts[0] * 60 + parts[1];
  } else if (parts.length === 1) {
    seconds = parts[0];
  }
  return seconds > 0 ? seconds * 1000 : 200000;
}

/**
 * YouTube Innertube ve HTML ytInitialData sectionListRenderer içeriğinden video listesini çıkarır.
 */
function extractTracksFromYouTubeSections(sections: any[]): YouTubeTrack[] {
  const tracks: YouTubeTrack[] = [];
  const seen = new Set<string>();

  for (const sec of sections) {
    const contents = sec?.itemSectionRenderer?.contents;
    if (!Array.isArray(contents)) continue;

    for (const item of contents) {
      const v = item?.videoRenderer;
      const id = v?.videoId;
      if (!id || seen.has(id)) continue;

      const title =
        v?.title?.runs?.map((r: any) => r.text).join("") ||
        v?.title?.simpleText;
      if (!title) continue;

      seen.add(id);
      const channelTitle =
        v?.ownerText?.runs?.[0]?.text ||
        v?.longBylineText?.runs?.[0]?.text ||
        "YouTube";

      const durationText =
        v?.lengthText?.simpleText ||
        v?.lengthText?.runs?.[0]?.text;
      const durationMs = parseDurationText(durationText);

      const thumbs = v?.thumbnail?.thumbnails;
      const thumbnail =
        (Array.isArray(thumbs) && thumbs[thumbs.length - 1]?.url) ||
        `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

      tracks.push({
        id,
        title: decodeHtmlEntities(title),
        channelTitle: decodeHtmlEntities(channelTitle),
        thumbnail,
        durationMs,
        durationFormatted: formatDuration(durationMs),
      });

      if (tracks.length >= 15) return tracks;
    }
  }

  return tracks;
}

async function searchViaYouTubeDataApi(trimmed: string, apiKey: string): Promise<YouTubeTrack[] | null> {
  if (Date.now() < ytApiQuotaCooldownUntil) {
    return null;
  }
  const kvCooldown = await kvGet("yt_api_quota_cooldown");
  if (kvCooldown === "true") {
    ytApiQuotaCooldownUntil = Date.now() + 5 * 60 * 1000;
    return null;
  }

  const searchUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=15&q=${encodeURIComponent(
    trimmed
  )}&key=${apiKey}`;

  const searchRes = await fetch(searchUrl, {
    cache: "no-store",
    signal: AbortSignal.timeout(4500),
  });

  if (!searchRes.ok) {
    const errText = await searchRes.text();
    console.warn("YouTube API search error:", searchRes.status, errText.slice(0, 300));
    if (searchRes.status === 429 || searchRes.status === 403) {
      ytApiQuotaCooldownUntil = Date.now() + YT_QUOTA_COOLDOWN_MS;
      await kvSet("yt_api_quota_cooldown", "true", 900);
    }
    return null;
  }

  const searchData = await searchRes.json();
  const items = searchData.items || [];
  if (items.length === 0) return [];

  const videoIds = items
    .map((item: any) => item.id?.videoId)
    .filter(Boolean)
    .join(",");

  if (!videoIds) return [];

  const detailsUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id=${videoIds}&key=${apiKey}`;
  const detailsRes = await fetch(detailsUrl, {
    cache: "no-store",
    signal: AbortSignal.timeout(4500),
  });

  const detailsMap = new Map<string, any>();
  if (detailsRes.ok) {
    const detailsData = await detailsRes.json();
    for (const item of detailsData.items || []) {
      detailsMap.set(item.id, item);
    }
  }

  return items
    .map((item: any) => {
      const id = item.id?.videoId;
      if (!id) return null;

      const detail = detailsMap.get(id);
      const snippet = detail?.snippet || item.snippet || {};
      const durationMs = detail?.contentDetails?.duration
        ? parseISO8601Duration(detail.contentDetails.duration)
        : 200000;

      const thumbnail =
        snippet.thumbnails?.medium?.url ||
        snippet.thumbnails?.high?.url ||
        snippet.thumbnails?.default?.url ||
        `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

      return {
        id,
        title: decodeHtmlEntities(snippet.title || "YouTube Videosu"),
        channelTitle: decodeHtmlEntities(snippet.channelTitle || "YouTube"),
        thumbnail,
        durationMs,
        durationFormatted: formatDuration(durationMs),
      };
    })
    .filter(Boolean) as YouTubeTrack[];
}

async function searchViaInnertube(trimmed: string): Promise<YouTubeTrack[] | null> {
  try {
    const res = await fetch("https://www.youtube.com/youtubei/v1/search?prettyPrint=false", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: "WEB",
            clientVersion: "2.20240501.00.00",
            hl: "tr",
            gl: "TR",
          },
        },
        query: trimmed,
      }),
      signal: AbortSignal.timeout(4500),
    });

    if (!res.ok) return null;
    const data = await res.json();
    const sections =
      data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
        ?.contents || [];
    const tracks = extractTracksFromYouTubeSections(sections);
    return tracks.length > 0 ? tracks : null;
  } catch (err) {
    console.warn("YouTube Innertube fallback error:", err);
    return null;
  }
}

async function searchViaYouTubeHtml(trimmed: string): Promise<YouTubeTrack[] | null> {
  try {
    const res = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(trimmed)}`,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          "Accept-Language": "tr-TR,tr;q=0.9,en;q=0.8",
          Cookie: "SOCS=CAESHAgBEhJnd3NfMjAyMzA4MTAtMF9SQzIaAmVuIAEaBgiA_LyaBg",
        },
        signal: AbortSignal.timeout(5000),
      }
    );

    if (!res.ok) return null;
    const html = await res.text();
    const match = html.match(/var ytInitialData = (\{.*?\});<\/script>/);
    if (!match) return null;

    const data = JSON.parse(match[1]);
    const sections =
      data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
        ?.contents || [];
    const tracks = extractTracksFromYouTubeSections(sections);
    return tracks.length > 0 ? tracks : null;
  } catch (err) {
    console.warn("YouTube HTML fallback error:", err);
    return null;
  }
}

function storeSearchCache(cacheKey: string, tracks: YouTubeTrack[]) {
  if (tracks.length === 0) return;
  if (searchCache.size > 200) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey) searchCache.delete(oldestKey);
  }
  searchCache.set(cacheKey, { timestamp: Date.now(), tracks });
}

export async function GET(request: NextRequest) {
  try {
    const query = request.nextUrl.searchParams.get("q");
    if (!query || query.trim() === "") {
      return NextResponse.json({ tracks: [] });
    }

    const trimmed = query.trim();
    const cacheKey = trimmed.toLowerCase();

    // 1. RAM önbelleği
    const cached = searchCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return NextResponse.json({ tracks: cached.tracks });
    }

    // 2. Paylaşımlı Upstash Redis / KV önbelleği (Tüm oda ve instance'larda ortak)
    const kvCached = await kvGet(`yt_search:${cacheKey}`);
    if (kvCached) {
      try {
        const parsed = JSON.parse(kvCached) as YouTubeTrack[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          storeSearchCache(cacheKey, parsed);
          return NextResponse.json({ tracks: parsed });
        }
      } catch {}
    }

    // 3. Birincil Kaynak: YouTube Data API v3 (kota varsa)
    const apiKey =
      process.env.YOUTUBE_API_KEY ||
      process.env.NEXT_PUBLIC_YOUTUBE_API_KEY;

    let tracks: YouTubeTrack[] | null = null;

    if (apiKey) {
      tracks = await searchViaYouTubeDataApi(trimmed, apiKey);
    }

    // 4. Yedek 1: YouTube Innertube API (Kota sınırı olmadan doğrudan arama)
    if (!tracks || tracks.length === 0) {
      tracks = await searchViaInnertube(trimmed);
    }

    // 5. Yedek 2: YouTube HTML ytInitialData ayrıştırma
    if (!tracks || tracks.length === 0) {
      tracks = await searchViaYouTubeHtml(trimmed);
    }

    if (tracks && tracks.length > 0) {
      storeSearchCache(cacheKey, tracks);
      await kvSet(`yt_search:${cacheKey}`, JSON.stringify(tracks), KV_SEARCH_TTL_SEC);
      return NextResponse.json({ tracks });
    }

    return NextResponse.json(
      { tracks: [], error: "YouTube arama sonuçları şu an alınamıyor." },
      { status: 503 }
    );
  } catch (err: any) {
    console.error("YouTube search route catch:", err);
    return NextResponse.json({ tracks: [], error: err.message }, { status: 500 });
  }
}
