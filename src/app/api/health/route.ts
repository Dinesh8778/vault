import { NextResponse } from "next/server";
import { getSystemHealthStatus } from "@/services/system.service";

export async function GET() {
  const health = await getSystemHealthStatus();
  return NextResponse.json(health, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
