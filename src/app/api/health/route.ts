import { NextResponse } from "next/server";
import { getSystemHealthStatus } from "@/services/system.service";

export async function GET() {
  const health = await getSystemHealthStatus();
  return NextResponse.json(health, {
    status: health.status === "ok" ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
