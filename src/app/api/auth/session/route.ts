import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/auth/middleware";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) {
    return auth.response;
  }

  return NextResponse.json(
    {
      authenticated: true,
      source: auth.context.source,
      owner: {
        name: auth.context.session.name,
        initials: auth.context.session.initials,
      },
      issuedAt: new Date(auth.context.session.iat * 1000).toISOString(),
      expiresAt: new Date(auth.context.session.exp * 1000).toISOString(),
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
