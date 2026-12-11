import { NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env";
import { getClientIdentifier } from "@/lib/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { loginRequestSchema } from "@/lib/validation/auth";
import { loginOwner } from "@/services/auth.service";

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: { code: "INVALID_JSON", message: "Request body must be valid JSON." } },
      { status: 400 }
    );
  }

  const parsed = loginRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Invalid login payload.",
          details: parsed.error.flatten(),
        },
      },
      { status: 400 }
    );
  }

  const clientIdentifier = getClientIdentifier(request.headers);
  const result = await loginOwner({
    passphrase: parsed.data.passphrase,
    clientType: parsed.data.clientType,
    clientIdentifier,
  });

  if (!result.ok) {
    const headers: Record<string, string> = { "Cache-Control": "no-store" };
    if (result.retryAfterSeconds) {
      headers["Retry-After"] = String(result.retryAfterSeconds);
    }
    return NextResponse.json(
      { error: { code: result.code, message: result.message } },
      { status: result.status, headers }
    );
  }

  const env = getServerEnv();
  const responseBody: {
    authenticated: true;
    owner: { name: string; initials: string };
    expiresAt: string;
    token?: string;
  } = {
    authenticated: true,
    owner: {
      name: result.session.name,
      initials: result.session.initials,
    },
    expiresAt: result.expiresAt,
  };

  if (result.clientType === "mobile") {
    responseBody.token = result.token;
  }

  const response = NextResponse.json(responseBody, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });

  if (result.clientType === "web") {
    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: result.token,
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: env.VAULT_SESSION_TTL_SECONDS,
    });
  }

  return response;
}
