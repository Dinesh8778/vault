import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { GET as session } from "@/app/api/auth/session/route";
import { GET as accounts } from "@/app/api/accounts/route";
import { requireApiAuth } from "@/lib/auth/middleware";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { proxy } from "@/proxy";

const base = "https://vault.example.test";
const passphrase = "synthetic-owner-passphrase";
const secret = "a-test-only-secret-for-vault-web-auth-000000";
let passwordHash: string;

beforeAll(async () => {
  passwordHash = await bcrypt.hash(passphrase, 4);
});

beforeEach(() => {
  vi.stubEnv("VAULT_PASSWORD_HASH", passwordHash);
  vi.stubEnv("VAULT_SESSION_SECRET", secret);
  vi.stubEnv("VAULT_OWNER_NAME", "Example Owner");
  vi.stubEnv("VAULT_OWNER_INITIALS", "EO");
  vi.stubEnv("VAULT_LOGIN_RATE_LIMIT_MAX", "5");
  vi.stubEnv("VAULT_LOGIN_RATE_LIMIT_WINDOW_SECONDS", "900");
  vi.stubEnv("VAULT_SESSION_TTL_SECONDS", "3600");
});

afterEach(() => vi.unstubAllEnvs());

function post(path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe("Web-only authentication", () => {
  it("returns 404 for removed mobile auth routes", async () => {
    const { token } = await createSessionToken({
      secret,
      name: "Example Owner",
      initials: "EO",
      ttlSeconds: 3600,
    });

    for (const path of ["/api/auth/mobile", "/api/auth/mobile/refresh", "/api/auth/mobile/logout"]) {
      const unauthRes = await proxy(post(path, { refreshToken: "vmr_" + "A".repeat(43) }));
      expect(unauthRes.status, `${path} (unauthenticated)`).toBe(404);

      const authRes = await proxy(
        post(path, {}, { Cookie: `${SESSION_COOKIE_NAME}=${token}` })
      );
      expect(authRes.status, `${path} (authenticated)`).toBe(404);
    }
  });

  it("rejects Authorization: Bearer tokens on protected routes even when well-formed", async () => {
    const { token: validSignedToken } = await createSessionToken({
      secret,
      name: "Example Owner",
      initials: "EO",
      ttlSeconds: 3600,
    });
    const fakeOpaqueMobileToken = "vma_" + "A".repeat(43);

    for (const bearer of [validSignedToken, fakeOpaqueMobileToken]) {
      const req = new NextRequest(base + "/api/accounts", {
        headers: { Authorization: `Bearer ${bearer}` },
      });

      const proxyRes = await proxy(req);
      expect(proxyRes.status).toBe(401);

      const authRes = await requireApiAuth(req);
      expect(authRes.ok).toBe(false);
      if (!authRes.ok) {
        expect(authRes.response.status).toBe(401);
      }

      const routeRes = await accounts(req);
      expect(routeRes.status).toBe(401);
    }
  });

  it("rejects mobile login requests with a 400 validation error", async () => {
    const res = await login(
      post("/api/auth/login", { clientType: "mobile", passphrase })
    );
    expect(res.status).toBe(400);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
  });

  it("keeps web login (default and explicit web), cookie session, expiry, and logout working", async () => {
    vi.stubEnv("NODE_ENV", "production");

    for (const body of [{ passphrase }, { passphrase, clientType: "web" }]) {
      const loginRes = await login(
        post("/api/auth/login", body, { "x-forwarded-for": "198.51.100.10" })
      );
      expect(loginRes.status).toBe(200);
      const setCookie = loginRes.headers.get("set-cookie");
      expect(setCookie).not.toBeNull();
      expect(setCookie).toContain("Max-Age=3600");
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("SameSite=lax");
      expect(setCookie).toContain("Secure");
      expect(await loginRes.json()).toEqual({
        authenticated: true,
        owner: { name: "Example Owner", initials: "EO" },
        expiresAt: expect.any(String),
      });

      const cookiePair = setCookie!.split(";")[0];
      const sessionReq = new NextRequest(base + "/api/auth/session", {
        headers: { Cookie: cookiePair },
      });
      expect((await proxy(sessionReq)).headers.get("x-middleware-next")).toBe("1");
      const sessionRes = await session(sessionReq);
      expect(sessionRes.status).toBe(200);
      expect(await sessionRes.json()).toMatchObject({
        authenticated: true,
        source: "cookie",
      });

      const logoutRes = await logout(
        post("/api/auth/logout", undefined, { Cookie: cookiePair })
      );
      expect(logoutRes.status).toBe(200);
      expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");
      expect(await logoutRes.json()).toEqual({ authenticated: false });
    }

    const { token: expiredToken } = await createSessionToken({
      secret,
      name: "Example Owner",
      initials: "EO",
      ttlSeconds: 60,
      nowSeconds: Math.floor(Date.now() / 1000) - 120,
    });
    const expiredReq = new NextRequest(base + "/api/auth/session", {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${expiredToken}` },
    });
    const expiredProxyRes = await proxy(expiredReq);
    expect(expiredProxyRes.status).toBe(401);
    expect(await expiredProxyRes.json()).toMatchObject({
      error: { code: "SESSION_EXPIRED" },
    });
    const expiredSessionRes = await session(expiredReq);
    expect(expiredSessionRes.status).toBe(401);
    expect(await expiredSessionRes.json()).toMatchObject({
      error: { code: "SESSION_EXPIRED" },
    });
  });
});
