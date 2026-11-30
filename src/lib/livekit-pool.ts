import { AccessToken, RoomServiceClient } from "livekit-server-sdk";
import { kvGet, kvSet, kvDel } from "./kv";

export interface LiveKitAccount {
  id: string;
  name: string;
  apiKey: string;
  apiSecret: string;
  wsUrl: string;
  httpUrl: string;
  isExhausted: boolean;
}

// In-memory kota durumu önbelleği (15 dakika = 900.000 ms)
const inMemoryExhaustedState: Record<string, number> = {};
const EXHAUSTED_COOLDOWN_MS = 15 * 60 * 1000; // 15 dakika

/**
 * Ortam değişkenlerinden LiveKit hesap havuzunu yükler.
 * LIVEKIT_API_KEY_1, LIVEKIT_API_KEY_2 veya LIVEKIT_API_KEY formatlarını otomatik tanır.
 */
const clean = (val?: string) => (val ? val.replace(/^["']|["']$/g, "").trim() : "");

export function getLiveKitAccounts(): LiveKitAccount[] {
  const accounts: LiveKitAccount[] = [];

  // Dinamik olarak 1'den 10'a kadar tüm tanımlı LiveKit hesaplarını yükle
  for (let i = 1; i <= 10; i++) {
    const k = clean(
      process.env[`LIVEKIT_API_KEY_${i}`] ||
      (i === 1 ? (process.env.LIVEKIT_API_KEY || process.env.NEXT_PUBLIC_LIVEKIT_API_KEY) : undefined)
    );
    const s = clean(
      process.env[`LIVEKIT_API_SECRET_${i}`] ||
      (i === 1 ? (process.env.LIVEKIT_API_SECRET || process.env.LIVEKIT_SECRET) : undefined)
    );
    const u = clean(
      process.env[`LIVEKIT_URL_${i}`] ||
      (i === 1 ? (process.env.LIVEKIT_URL || process.env.NEXT_PUBLIC_LIVEKIT_URL) : undefined)
    );
    const isDead = clean(process.env[`LIVEKIT_EXHAUSTED_${i}`]) === "true";

    if (k && s && u) {
      accounts.push({
        id: `account_${i}`,
        name: `LiveKit API #${i}`,
        apiKey: k,
        apiSecret: s,
        wsUrl: u,
        httpUrl: u.replace(/^wss:/, "https:").replace(/^ws:/, "http:"),
        isExhausted:
          isDead ||
          (!!inMemoryExhaustedState[`account_${i}`] &&
            Date.now() - inMemoryExhaustedState[`account_${i}`] < EXHAUSTED_COOLDOWN_MS),
      });
    }
  }

  return accounts;
}

/**
 * Hatayı analiz edip LiveKit kota aşımı veya limit hatası olup olmadığını tespit eder.
 */
export function isQuotaExceededError(err: unknown): boolean {
  if (!err) return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("quota") ||
    msg.includes("limit") ||
    msg.includes("exceeded") ||
    msg.includes("too many requests") ||
    msg.includes("resource exhausted") ||
    msg.includes("429") ||
    msg.includes("credit") ||
    msg.includes("max participant") ||
    msg.includes("bandwidth")
  );
}

/**
 * Bir hesabı kota tükenmiş olarak işaretler (Hem bellekte hem de varsa KV'de 15 dakika süreyle).
 */
export async function markAccountAsExhausted(accountId: string) {
  inMemoryExhaustedState[accountId] = Date.now();
  await kvSet(`quota_exhausted:${accountId}`, "true", 900); // 15 dakika cooldown
  console.warn(`[LiveKit Pool] ${accountId} kotası doldu olarak işaretlendi (15 dk cooldown), diğer hesaba geçiliyor.`);
}

// In-memory 45 saniyelik sağlık kontrolü önbelleği
const healthCheckCache: Record<string, { healthy: boolean; checkedAt: number }> = {};

/**
 * LiveKit Cloud'a doğrudan `/rtc/v1/validate` isteği atarak bağlantı dakikası (429) limitini sorgular.
 */
export async function probeAccountHealth(account: LiveKitAccount, force = false): Promise<boolean> {
  const cached = healthCheckCache[account.id];
  if (!force && cached && Date.now() - cached.checkedAt < 45000) {
    return cached.healthy;
  }

  try {
    const at = new AccessToken(account.apiKey, account.apiSecret, {
      identity: "health-probe",
      ttl: "5m",
    });
    at.addGrant({ roomJoin: true, room: "health-probe" });
    const token = await at.toJwt();
    const validateUrl = `${account.httpUrl}/rtc/v1/validate?access_token=${token}`;

    const res = await fetch(validateUrl, { signal: AbortSignal.timeout(3500) });
    if (res.status === 429) {
      console.warn(`[LiveKit Pool] ${account.id} (${account.name}) 429 Connection limit exceeded.`);
      await markAccountAsExhausted(account.id);
      healthCheckCache[account.id] = { healthy: false, checkedAt: Date.now() };
      return false;
    }
    if (res.status === 401) {
      console.warn(`[LiveKit Pool] ${account.id} (${account.name}) 401 Invalid credentials (API Key or Secret wrong).`);
      healthCheckCache[account.id] = { healthy: false, checkedAt: Date.now() };
      return false;
    }

    // 200 OK veya 400 Bad Request (join_request is required) hesabın aktif ve kotası olduğunu doğrular!
    healthCheckCache[account.id] = { healthy: true, checkedAt: Date.now() };
    return true;
  } catch (err) {
    if (isQuotaExceededError(err)) {
      await markAccountAsExhausted(account.id);
      healthCheckCache[account.id] = { healthy: false, checkedAt: Date.now() };
      return false;
    }
    return true;
  }
}

/**
 * Bir hesabın anlık durumunu (KV, bellek ve canlı probe ile) doğrular.
 */
async function isAccountHealthy(account: LiveKitAccount, force = false): Promise<boolean> {
  if (!force) {
    const isMemoryExhausted =
      inMemoryExhaustedState[account.id] &&
      Date.now() - inMemoryExhaustedState[account.id] < EXHAUSTED_COOLDOWN_MS;

    if (isMemoryExhausted) {
      return false;
    }
    const kvState = await kvGet(`quota_exhausted:${account.id}`);
    if (kvState === "true") {
      inMemoryExhaustedState[account.id] = Date.now();
      return false;
    }
  }

  const isHealthy = await probeAccountHealth(account, force);
  return isHealthy;
}

/**
 * Metin tabanlı tutarlı hash (Consistent Hashing) algoritması
 * Oda ismini sağlıklı hesaplar arasında eşit ve deterministik dağıtır.
 */
function consistentHash(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

/**
 * Verilen oda için doğru LiveKit hesabını bulur / atar.
 * 1. Odanın daha önce hangi hesaba atandığını KV'den kontrol eder.
 * 2. Odada halihazırda katılımcı var mı diye LiveKit hesaplarını sorgular.
 * 3. Yeni oda ise sağlıklı hesaplar arasında tutarlı dağıtım yapar.
 */
export async function getAssignedAccountForRoom(roomName: string): Promise<{
  account: LiveKitAccount;
  roomService: RoomServiceClient;
}> {
  const allAccounts = getLiveKitAccounts();
  if (allAccounts.length === 0) {
    throw new Error("Hiçbir LiveKit API hesabı konfigüre edilmemiş.");
  }

  const cleanRoom = roomName.trim().toLowerCase();

  // 1. Adım: Varsa KV / Redis önbelleğinden odanın bağlı olduğu hesabı kontrol et
  const cachedAccountId = await kvGet(`room_assigned:${cleanRoom}`);
  if (cachedAccountId) {
    const cachedAcc = allAccounts.find((a) => a.id === cachedAccountId);
    if (cachedAcc && (await isAccountHealthy(cachedAcc))) {
      return {
        account: cachedAcc,
        roomService: new RoomServiceClient(cachedAcc.httpUrl, cachedAcc.apiKey, cachedAcc.apiSecret),
      };
    } else {
      // Önbellekteki hesap sağlıksız veya kotası dolmuş, odanın eski kaydını sil!
      await kvDel(`room_assigned:${cleanRoom}`);
    }
  }

  // 2. Adım: Sağlıklı hesapları filtrele
  const healthyAccounts: LiveKitAccount[] = [];
  for (const acc of allAccounts) {
    if (await isAccountHealthy(acc)) {
      healthyAccounts.push(acc);
    }
  }

  // 2.1 Adım: Eğer tüm hesaplar kapalı görünüyorsa (eski env/cache bayrakları yüzünden),
  // pes etme! Tüm hesaplara force canlı probe at ve çalışanları anında dirilt!
  if (healthyAccounts.length === 0) {
    console.warn("[LiveKit Pool] Aktif hesap bulunamadı, tüm hesaplar canlı probe ile yeniden test ediliyor...");
    for (const acc of allAccounts) {
      if (await isAccountHealthy(acc, true)) {
        console.log(`[LiveKit Pool] ${acc.id} (${acc.name}) canlı testten başarıyla geçti ve tekrar aktive edildi!`);
        delete inMemoryExhaustedState[acc.id];
        await kvDel(`quota_exhausted:${acc.id}`);
        healthyAccounts.push(acc);
      }
    }
  }

  if (healthyAccounts.length === 0) {
    throw new Error("Tüm LiveKit hesaplarının kotası dolmuş veya geçersiz görünüyor. Lütfen API anahtarlarını kontrol edin.");
  }

  // 3. Adım: Bu oda halihazırda bir hesapta aktif mi diye kontrol et
  for (const acc of healthyAccounts) {
    try {
      const client = new RoomServiceClient(acc.httpUrl, acc.apiKey, acc.apiSecret);
      const existingRooms = await client.listRooms([cleanRoom]);
      if (existingRooms && existingRooms.length > 0) {
        // Oda bu hesapta aktif! Yeni kullanıcıyı da kesinlikle buraya bağlamalıyız.
        await kvSet(`room_assigned:${cleanRoom}`, acc.id, 7200); // 2 saat geçerli
        return { account: acc, roomService: client };
      }
    } catch (err) {
      if (isQuotaExceededError(err)) {
        await markAccountAsExhausted(acc.id);
      }
    }
  }

  // 4. Adım: Oda hiçbir hesapta henüz aktif değil (yeni açılıyor).
  // Güncel sağlıklı hesaplar arasından tutarlı hash ile birini seç.
  const activeHealthy = healthyAccounts.filter((a) => !inMemoryExhaustedState[a.id]);
  const fallbackList = activeHealthy.length > 0 ? activeHealthy : healthyAccounts;

  const chosenIndex = consistentHash(cleanRoom) % fallbackList.length;
  const chosenAccount = fallbackList[chosenIndex];

  // Atamayı önbelleğe yaz
  await kvSet(`room_assigned:${cleanRoom}`, chosenAccount.id, 7200);

  return {
    account: chosenAccount,
    roomService: new RoomServiceClient(chosenAccount.httpUrl, chosenAccount.apiKey, chosenAccount.apiSecret),
  };
}

/**
 * Bir oda ve kullanıcı için token üretir.
 * Kilitli oda kontrolünü yapar, kota hatası alırsa otomatik sıradaki hesaba aktarır.
 */
export async function createRoomToken(roomName: string, username: string) {
  const cleanRoom = roomName.trim().toLowerCase();
  const cleanUser = username.trim();

  let attempts = 0;
  const maxAttempts = 3;

  while (attempts < maxAttempts) {
    attempts++;
    const { account, roomService } = await getAssignedAccountForRoom(cleanRoom);

    try {
      // 1. Kilitli oda kontrolü
      const rooms = await roomService.listRooms([cleanRoom]);
      if (rooms && rooms.length > 0) {
        const activeRoom = rooms[0];
        if (activeRoom.metadata) {
          try {
            const parsedMeta = JSON.parse(activeRoom.metadata);
            if (parsedMeta.locked) {
              const participants = await roomService.listParticipants(cleanRoom);
              const alreadyInRoom = participants.some(
                (p) => p.name === cleanUser || p.identity.startsWith(`${cleanUser}#`)
              );
              if (!alreadyInRoom) {
                return {
                  error: "🔒 Bu oda kilitlenmiştir! Odaya bağlı katılımcılar oda kilidini açana kadar yeni giriş yapılamaz.",
                  status: 403,
                };
              }
            }
          } catch {
            // metadata parse hatası yok sayılır
          }
        }
      }

      // 2. Çakışmaları engellemek için benzersiz `identity` üretimi
      const uniqueTag = Math.floor(1000 + Math.random() * 9000);
      const participantIdentity = `${cleanUser}#${uniqueTag}`;

      // 3. Token oluşturma (ttl: 24 saat)
      const at = new AccessToken(account.apiKey, account.apiSecret, {
        identity: participantIdentity,
        name: cleanUser,
        ttl: "24h",
      });

      at.addGrant({
        roomJoin: true,
        room: cleanRoom,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
        canUpdateOwnMetadata: true,
      });

      const token = await at.toJwt();

      return {
        token,
        wsUrl: account.wsUrl,
        accountId: account.id,
        accountName: account.name,
      };
    } catch (err) {
      if (isQuotaExceededError(err)) {
        await markAccountAsExhausted(account.id);
        // Döngü sonraki sağlıklı hesabı deneyecek
        continue;
      }
      throw err;
    }
  }

  throw new Error("Uygun LiveKit bağlantısı kurulamadı. Lütfen kısa süre sonra tekrar deneyin.");
}
