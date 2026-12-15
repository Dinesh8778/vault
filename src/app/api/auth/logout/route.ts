import { NextResponse } from "next/server";
import { handleServiceError, jsonNoStore } from "@/lib/api/responses";
import { revokeMobileSession } from "@/services/mobile-auth.service";
import { requireApiAuth } from "@/lib/auth/middleware";
import { SESSION_COOKIE_NAME } from "@/lib/auth/session";

export async function POST(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) {
    return auth.response;
  }

  if (auth.context.mobile) {
    try {
      await revokeMobileSession({ sessionId: auth.context.session.jti });
      return jsonNoStore({ authenticated: false });
    } catch (error) {
      return handleServiceError(error);
    }
  }

  const response = NextResponse.json(
    { authenticated: false },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );

  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });

  return response;
}
