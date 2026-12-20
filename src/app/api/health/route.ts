import { NextResponse } from "next/server";
import { getWebHealth } from "@/lib/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const { ok, checks } = await getWebHealth();

  return NextResponse.json(
    {
      ok,
      service: "neon-fuse-web",
      status: ok ? "ready" : "unready",
      checks,
      timestamp: new Date().toISOString()
    },
    {
      status: ok ? 200 : 503,
      headers: { "Cache-Control": "no-store" }
    }
  );
}
