import { NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { getClientIdentifier } from "@/lib/auth/rate-limit";
import { SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { loginRequestSchema } from "@/lib/validation/auth";
import { loginOwner } from "@/services/auth.service";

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
