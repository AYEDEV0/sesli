import { NextResponse } from "next/server";
import { getLiveKitAccounts, probeAccountHealth } from "@/lib/livekit-pool";
import { kvGet } from "@/lib/kv";

export const dynamic = "force-dynamic";

export async function GET() {
  const accounts = getLiveKitAccounts();

  const statuses = await Promise.all(
    accounts.map(async (acc) => {
      const isHealthy = await probeAccountHealth(acc, true);
      const kvExhausted = await kvGet(`quota_exhausted:${acc.id}`);

      return {
        id: acc.id,
        name: acc.name,
        keyMasked: acc.apiKey.slice(0, 6) + "..." + acc.apiKey.slice(-4),
        wsUrl: acc.wsUrl,
        liveProbeHealthy: isHealthy,
        kvExhausted: kvExhausted === "true",
      };
    })
  );

  return NextResponse.json({
    timestamp: new Date().toISOString(),
    totalAccountsConfigured: accounts.length,
    accounts: statuses,
  });
}
