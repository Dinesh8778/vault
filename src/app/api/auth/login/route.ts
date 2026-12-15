import { NextResponse } from "next/server";
import { getRequiredPasswordHash, getRequiredSessionSecret, getServerEnv } from "@/lib/env";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  rateLimitedResponse,
  validationErrorResponse,
} from "@/lib/api/responses";
import { verifyOwnerPassphrase } from "@/lib/auth/password";
import { getClientIdentifier } from "@/lib/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { loginRequestSchema } from "@/lib/validation/auth";
import { loginOwner } from "@/services/auth.service";
import { createMobileSession, mobileRateLimit } from "@/services/mobile-auth.service";

async function loginMobile(passphrase: string) {
  const env = getServerEnv();
  let passwordHash: string;
  try {
    getRequiredSessionSecret();
    passwordHash = getRequiredPasswordHash();
  } catch {
    return jsonNoStore(
      { error: { code: "AUTH_NOT_CONFIGURED", message: "Owner authentication is not configured." } },
      500
    );
  }

  const retryAfter = await mobileRateLimit(
    "login", env.VAULT_LOGIN_RATE_LIMIT_MAX, env.VAULT_LOGIN_RATE_LIMIT_WINDOW_SECONDS
  );
  if (retryAfter) return rateLimitedResponse(retryAfter);

  if (!(await verifyOwnerPassphrase(passphrase, passwordHash))) {
    return jsonNoStore(
      { error: { code: "INVALID_PASSPHRASE", message: "Incorrect passphrase." } },
      401
    );
  }
  return jsonNoStore(await createMobileSession());
}

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return invalidJsonResponse();
  }

  const parsed = loginRequestSchema.safeParse(rawBody);
  if (!parsed.success) return validationErrorResponse(parsed.error);

  try {
    if (parsed.data.clientType === "mobile") {
      return await loginMobile(parsed.data.passphrase);
    }

    const result = await loginOwner({
      passphrase: parsed.data.passphrase,
      clientIdentifier: getClientIdentifier(request.headers),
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

    const response = jsonNoStore({
      authenticated: true,
      owner: { name: result.session.name, initials: result.session.initials },
      expiresAt: result.expiresAt,
    });

    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: result.token,
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: getServerEnv().VAULT_SESSION_TTL_SECONDS,
    });
    return response;
  } catch (error) {
    return handleServiceError(error);
  }
}
