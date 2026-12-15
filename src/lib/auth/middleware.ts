import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { getRequiredSessionSecret } from "@/lib/env";
import { handleServiceError, jsonNoStore } from "@/lib/api/responses";
import { mobileAccessTokenPattern } from "@/lib/auth/mobile-tokens";
import { verifyMobileAccess } from "@/services/mobile-auth.service";
import {
  extractTokenFromHeadersAndCookies,
  SESSION_COOKIE_NAME,
  type SessionPayload,
  verifySessionToken,
} from "@/lib/auth/session";

export type AuthContext = {
  session: SessionPayload;
  source: "bearer" | "cookie";
  mobile: boolean;
};

function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(pair.slice(idx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Authenticates an incoming Request from either an Authorization Bearer token
 * (for future native mobile clients) or the HTTP-only web session cookie.
 */
export async function authenticateRequest(
  request: Request
): Promise<
  | { ok: true; context: AuthContext }
  | { ok: false; status: 401 | 500; code: string; message: string }
> {
  let secret: string;
  try {
    secret = getRequiredSessionSecret();
  } catch {
    return {
      ok: false,
      status: 500,
      code: "AUTH_MISCONFIGURED",
      message: "Authentication is not configured.",
    };
  }

  const cookieToken = parseCookieValue(request.headers.get("cookie"), SESSION_COOKIE_NAME);
  const extracted = extractTokenFromHeadersAndCookies({
    authorizationHeader: request.headers.get("authorization"),
    cookieToken,
  });

  if (!extracted) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: "Authentication required.",
    };
  }

  const mobile = extracted.source === "bearer" && mobileAccessTokenPattern.test(extracted.token);
  const verification = mobile
    ? await verifyMobileAccess(extracted.token)
    : await verifySessionToken(extracted.token, secret);
  if (!verification.valid) {
    return {
      ok: false,
      status: 401,
      code: verification.reason === "expired" ? "SESSION_EXPIRED" : "INVALID_SESSION",
      message:
        verification.reason === "expired"
          ? "Your session has expired. Unlock VAULT again."
          : "Invalid authentication session.",
    };
  }

  return {
    ok: true,
    context: {
      session: verification.payload,
      source: extracted.source,
      mobile,
    },
  };
}

/**
 * Route Handler guard returning a typed NextResponse error when unauthenticated.
 */
export async function requireApiAuth(
  request: Request
): Promise<
  | { ok: true; context: AuthContext }
  | { ok: false; response: NextResponse }
> {
  try {
    const result = await authenticateRequest(request);
    if (result.ok) return result;
    return {
      ok: false,
      response: jsonNoStore(
        { error: { code: result.code, message: result.message } },
        result.status
      ),
    };
  } catch (error) {
    return { ok: false, response: handleServiceError(error) };
  }
}

/**
 * Server Component helper for reading the verified owner session cookie.
 */
export async function getServerSession(): Promise<SessionPayload | null> {
  const secret = process.env.VAULT_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    return null;
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const verification = await verifySessionToken(token, secret);
  return verification.valid ? verification.payload : null;
}
