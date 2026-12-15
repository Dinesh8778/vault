import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { POST as refresh } from "@/app/api/auth/mobile/refresh/route";
import { POST as mobileLogout } from "@/app/api/auth/mobile/logout/route";
import { GET as session } from "@/app/api/auth/session/route";
import { GET as accounts } from "@/app/api/accounts/route";
import { POST as createTransaction } from "@/app/api/transactions/route";
import { prisma } from "@/lib/db";
import { proxy } from "@/proxy";
import { mobileRateLimit, rotateMobileSession, verifyMobileAccess } from "@/services/mobile-auth.service";

vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  const testUrl = process.env.VAULT_MOBILE_TEST_DATABASE_URL;
  if (testUrl) {
    const url = new URL(testUrl);
    if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" ||
        url.pathname !== "/vault_mobile_test" || url.search || url.hash) {
      throw new Error("Mobile auth tests require a disposable loopback database named vault_mobile_test.");
    }
  }
  return { prisma: new PrismaClient(testUrl ? { datasourceUrl: testUrl } : undefined) };
});

const base = "https://vault.example.test";
const passphrase = "synthetic-owner-passphrase";
const fakeRefreshToken = "vmr_" + "A".repeat(43);
const secret = "a-test-only-secret-for-vault-mobile-000000";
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
afterAll(() => prisma.$disconnect());

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function get(path: string, token?: string) {
  return new NextRequest(base + path, {
    headers: token ? { Authorization: "Bearer " + token } : {},
  });
}

async function unlockMobile() {
  const response = await login(post("/api/auth/login", { clientType: "mobile", passphrase }));
  expect(response.status).toBe(200);
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(response.headers.get("cache-control")).toBe("no-store");
  return response.json() as Promise<{
    token: string;
    refreshToken: string;
    expiresAt: string;
    refreshExpiresAt: string;
  }>;
}

it("keeps browser unlock, signed cookie authentication and cookie clearing compatible", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const response = await login(post("/api/auth/login", { passphrase }));
  expect(response.status).toBe(200);
  const cookie = response.headers.get("set-cookie")!;
  expect(cookie).toContain("Max-Age=3600");
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("SameSite=lax");
  expect(cookie).toContain("Secure");
  expect(await response.json()).toEqual({
    authenticated: true,
    owner: { name: "Example Owner", initials: "EO" },
    expiresAt: expect.any(String),
  });

  const headers = { Cookie: cookie.split(";")[0] };
  const request = new NextRequest(base + "/api/auth/session", { headers });
  expect((await proxy(request)).headers.get("x-middleware-next")).toBe("1");
  expect(await (await session(request)).json()).toMatchObject({ source: "cookie" });
  const cleared = await logout(post("/api/auth/logout", undefined, headers));
  expect(cleared.status).toBe(200);
  expect(cleared.headers.get("set-cookie")).toContain("Max-Age=0");
});

it("rejects missing authentication and validates mobile request bodies", async () => {
  expect((await accounts(get("/api/accounts"))).status).toBe(401);
  expect((await proxy(get("/api/accounts"))).status).toBe(401);
  expect((await proxy(post("/api/auth/mobile/refresh", {}))).headers.get("x-middleware-next")).toBe("1");
  for (const [handler, path, body] of [
    [login, "/api/auth/login", { clientType: "mobile", passphrase: "" }],
    [refresh, "/api/auth/mobile/refresh", { refreshToken: "bad-token" }],
    [mobileLogout, "/api/auth/mobile/logout", {}],
  ] as const) {
    const response = await handler(post(path, body));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
  }
  const malformed = await refresh(new NextRequest(base + "/api/auth/mobile/refresh", {
    method: "POST",
    body: "{",
  }));
  expect(await malformed.json()).toMatchObject({ error: { code: "INVALID_JSON" } });
});

describe.skipIf(!process.env.VAULT_MOBILE_TEST_DATABASE_URL)("mobile authentication on disposable PostgreSQL", () => {
  beforeEach(async () => {
    await prisma.mobileSession.deleteMany();
    await prisma.mobileAuthRateLimit.deleteMany();
  });

  it("stores only hashes, accepts access on a private route and rejects refresh as access", async () => {
    const tokens = await unlockMobile();
    const record = await prisma.mobileSession.findFirstOrThrow();
    expect(record.accessHash).toBe(createHash("sha256").update(tokens.token).digest("hex"));
    expect(record.refreshHash).toBe(createHash("sha256").update(tokens.refreshToken).digest("hex"));
    expect(record.accessExpiresAt.getTime() - record.accessIssuedAt.getTime()).toBe(600_000);

    const request = get("/api/accounts?view=options", tokens.token);
    expect((await proxy(request)).headers.get("x-middleware-next")).toBe("1");
    expect(await (await accounts(request)).json()).toEqual({ accounts: [] });
    expect(await (await session(get("/api/auth/session", tokens.token))).json())
      .toMatchObject({ authenticated: true, source: "bearer", expiresAt: tokens.expiresAt });
    const cookieOnly = new NextRequest(base + "/api/auth/session", {
      headers: { Cookie: "vault_session=" + tokens.token },
    });
    expect((await session(cookieOnly)).status).toBe(401);
    expect((await accounts(get("/api/accounts", tokens.refreshToken))).status).toBe(401);
    expect((await accounts(get("/api/accounts", "vma_" + "A".repeat(43)))).status).toBe(401);

    const invalid = await createTransaction(post("/api/transactions", { type: "EXPENSE" }, {
      Authorization: "Bearer " + tokens.token,
    }));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
  });

  it("enforces access and absolute refresh expiration at their boundaries", async () => {
    const tokens = await unlockMobile();
    const accessExpires = new Date(tokens.expiresAt);
    expect(await verifyMobileAccess(tokens.token, new Date(accessExpires.getTime() - 1)))
      .toMatchObject({ valid: true });
    expect(await verifyMobileAccess(tokens.token, accessExpires))
      .toEqual({ valid: false, reason: "expired" });
    const refreshExpires = new Date(tokens.refreshExpiresAt);
    expect(await rotateMobileSession(tokens.refreshToken, refreshExpires)).toBeNull();
    const rotated = await rotateMobileSession(tokens.refreshToken, new Date(refreshExpires.getTime() - 1));
    expect(rotated?.expiresAt).toBe(tokens.refreshExpiresAt);
    expect(rotated?.refreshExpiresAt).toBe(tokens.refreshExpiresAt);
    expect(await verifyMobileAccess(rotated!.token, refreshExpires))
      .toEqual({ valid: false, reason: "expired" });
  });

  it("permits one concurrent refresh, rejects replay and revokes both tokens on logout", async () => {
    const tokens = await unlockMobile();
    const renew = () => refresh(post("/api/auth/mobile/refresh", { refreshToken: tokens.refreshToken }));
    const responses = await Promise.all([renew(), renew()]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 401]);
    const rotated = await responses.find((response) => response.ok)!.json();
    expect(rotated.token).not.toBe(tokens.token);
    expect(rotated.refreshToken).not.toBe(tokens.refreshToken);
    expect(rotated.refreshExpiresAt).toBe(tokens.refreshExpiresAt);
    expect((await renew()).status).toBe(401);
    expect((await session(get("/api/auth/session", tokens.token))).status).toBe(401);

    await prisma.mobileSession.updateMany({ data: { accessExpiresAt: new Date(0) } });
    const expired = await session(get("/api/auth/session", rotated.token));
    expect(await expired.json()).toMatchObject({ error: { code: "SESSION_EXPIRED" } });
    const logoutRequest = () => post("/api/auth/mobile/logout", { refreshToken: rotated.refreshToken });
    expect((await mobileLogout(logoutRequest())).status).toBe(200);
    expect((await mobileLogout(logoutRequest())).status).toBe(200);
    expect(await prisma.mobileSession.count()).toBe(0);
    expect((await session(get("/api/auth/session", rotated.token))).status).toBe(401);
    expect((await refresh(post("/api/auth/mobile/refresh", rotated))).status).toBe(401);
  });

  it("also revokes a mobile session through authenticated logout", async () => {
    const tokens = await unlockMobile();
    const response = await logout(post("/api/auth/logout", undefined, {
      Authorization: "Bearer " + tokens.token,
    }));
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(await prisma.mobileSession.count()).toBe(0);
  });

  it("rate-limits mobile login and refresh before credential checking", async () => {
    vi.stubEnv("VAULT_LOGIN_RATE_LIMIT_MAX", "2");
    for (let index = 0; index < 2; index += 1) {
      const denied = await login(post("/api/auth/login", { clientType: "mobile", passphrase: "wrong" }, {
        "X-Forwarded-For": "192.0.2." + (index + 1),
      }));
      expect(denied.status).toBe(401);
    }
    const blocked = await login(post("/api/auth/login", { clientType: "mobile", passphrase }));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    const bucket = await prisma.mobileAuthRateLimit.findUniqueOrThrow({ where: { operation: "login" } });
    expect(await mobileRateLimit("login", 2, 900, bucket.windowEndsAt)).toBe(0);

    const attempts = await Promise.all(Array.from({ length: 31 }, () => (
      refresh(post("/api/auth/mobile/refresh", { refreshToken: fakeRefreshToken }))
    )));
    expect(attempts.filter((response) => response.status === 401)).toHaveLength(30);
    expect(attempts.filter((response) => response.status === 429)).toHaveLength(1);
  });
});
