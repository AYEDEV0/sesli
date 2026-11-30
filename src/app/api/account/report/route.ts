import { NextRequest, NextResponse } from "next/server";
import { markAccountAsExhausted } from "@/lib/livekit-pool";
import { kvDel } from "@/lib/kv";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const { accountId, room } = await request.json();
    if (!accountId) {
      return NextResponse.json({ error: "accountId gerekli" }, { status: 400 });
    }

    await markAccountAsExhausted(accountId);

    // Odanın eski hesaba pinini temizle ki bir sonraki token sağlıklı hesaba gitsin
    if (room) {
      await kvDel(`room_assigned:${String(room).trim().toLowerCase()}`);
    }

    return NextResponse.json({ success: true, accountId, room });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Raporlama hatası";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
