import { NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from "@/lib/auth/session";

const PUBLIC_PAGE_PATHS = new Set(["/login"]);
const PUBLIC_API_PATHS = new Set([
  "/api/health",
  "/api/auth/login",
]);

function isStaticAsset(pathname: string): boolean {
  return (
    pathname.startsWith("/_next") ||
    pathname === "/favicon.ico" ||
    pathname === "/icon.svg" ||
    pathname === "/apple-icon.png" ||
    pathname === "/icon-192.png" ||
    pathname === "/icon-512.png" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml"
  );
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isStaticAsset(pathname)) {
    return NextResponse.next();
  }

  const secret = process.env.VAULT_SESSION_SECRET ?? "";
  const cookieToken = request.cookies.get(SESSION_COOKIE_NAME)?.value ?? null;

  if (pathname === "/api/auth/mobile" || pathname.startsWith("/api/auth/mobile/")) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "Not found." } },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (pathname.startsWith("/api/")) {
    if (PUBLIC_API_PATHS.has(pathname)) {
      return NextResponse.next();
    }

    if (!secret || secret.length < 32) {
      return NextResponse.json(
        {
          error: {
            code: "AUTH_MISCONFIGURED",
            message: "Server authentication is not configured.",
          },
        },
        { status: 500, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (!cookieToken) {
      return NextResponse.json(
        {
          error: {
            code: "UNAUTHORIZED",
            message: "Authentication required.",
          },
        },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
    }

    const verification = await verifySessionToken(cookieToken, secret);
    if (!verification.valid) {
      return NextResponse.json(
        {
          error: {
            code: verification.reason === "expired" ? "SESSION_EXPIRED" : "INVALID_SESSION",
            message:
              verification.reason === "expired"
                ? "Your session has expired. Unlock VAULT again."
                : "Invalid authentication session.",
          },
        },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
    }

    return NextResponse.next();
  }

  const pageVerification =
    secret.length >= 32 && cookieToken
      ? await verifySessionToken(cookieToken, secret)
      : ({ valid: false, reason: "missing" } as const);

  if (PUBLIC_PAGE_PATHS.has(pathname)) {
    if (pageVerification.valid) {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  if (!pageVerification.valid) {
    const loginUrl = new URL("/login", request.url);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
