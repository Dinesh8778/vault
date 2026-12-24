import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../next.config";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth/session";

const prismaMock = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  tripEvent: {
    findMany: vi.fn(),
    createMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    upsert: vi.fn(),
    delete: vi.fn(),
  },
  category: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    aggregate: vi.fn(),
    createMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    upsert: vi.fn(),
    delete: vi.fn(),
  },
  vaultSettings: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
}));

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

import { GET as getTrips } from "@/app/api/trips/route";
import { GET as getCategories } from "@/app/api/categories/route";
import { GET as getVaultSettingsRoute } from "@/app/api/settings/vault/route";
import { GET as getHealth } from "@/app/api/health/route";

const secret = "a-test-only-secret-for-vault-hardening-0000";

async function authedGet(pathname: string) {
  const { token } = await createSessionToken({
    secret,
    name: "Example Owner",
    initials: "EO",
    ttlSeconds: 3600,
  });
  return new NextRequest(`https://vault.example.test${pathname}`, {
    headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` },
  });
}

describe("Private single-owner hardening", () => {
  beforeEach(() => {
    vi.stubEnv("VAULT_SESSION_SECRET", secret);
    vi.stubEnv("DATABASE_URL", "postgresql://example.test/db");
    vi.clearAllMocks();
  });

  afterEach(() => vi.unstubAllEnvs());

  it("GET /api/trips is read-only and performs no writes when table is empty", async () => {
    prismaMock.tripEvent.findMany.mockResolvedValue([]);

    const res = await getTrips(await authedGet("/api/trips"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ trips: [] });
    expect(prismaMock.tripEvent.findMany).toHaveBeenCalledOnce();
    expect(prismaMock.tripEvent.createMany).not.toHaveBeenCalled();
    expect(prismaMock.tripEvent.create).not.toHaveBeenCalled();
    expect(prismaMock.tripEvent.update).not.toHaveBeenCalled();
    expect(prismaMock.tripEvent.upsert).not.toHaveBeenCalled();
    expect(prismaMock.tripEvent.delete).not.toHaveBeenCalled();
  });

  it("GET /api/categories is read-only and does not auto-create Laundry categories", async () => {
    prismaMock.category.findMany.mockResolvedValue([]);

    const res = await getCategories(await authedGet("/api/categories"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ categories: [] });
    expect(prismaMock.category.findMany).toHaveBeenCalledOnce();
    expect(prismaMock.category.createMany).not.toHaveBeenCalled();
    expect(prismaMock.category.create).not.toHaveBeenCalled();
    expect(prismaMock.category.update).not.toHaveBeenCalled();
    expect(prismaMock.category.upsert).not.toHaveBeenCalled();
    expect(prismaMock.category.delete).not.toHaveBeenCalled();
  });

  it("GET /api/settings/vault is read-only when default row is missing", async () => {
    prismaMock.vaultSettings.findUnique.mockResolvedValue(null);

    const res = await getVaultSettingsRoute(await authedGet("/api/settings/vault"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: "default",
      monthlyReservePaise: 0,
    });
    expect(prismaMock.vaultSettings.findUnique).toHaveBeenCalledOnce();
    expect(prismaMock.vaultSettings.upsert).not.toHaveBeenCalled();
    expect(prismaMock.vaultSettings.create).not.toHaveBeenCalled();
    expect(prismaMock.vaultSettings.update).not.toHaveBeenCalled();
  });

  it("GET /api/health returns only {status, timestamp} and 503 when degraded", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([{ "?column?": 1 }]);
    const okRes = await getHealth();
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as Record<string, unknown>;
    expect(Object.keys(okBody).sort()).toEqual(["status", "timestamp"]);
    expect(okBody.status).toBe("ok");
    expect(typeof okBody.timestamp).toBe("string");

    prismaMock.$queryRaw.mockRejectedValueOnce(new Error("db down"));
    const downRes = await getHealth();
    expect(downRes.status).toBe(503);
    const downBody = (await downRes.json()) as Record<string, unknown>;
    expect(Object.keys(downBody).sort()).toEqual(["status", "timestamp"]);
    expect(downBody.status).toBe("degraded");

    vi.stubEnv("DATABASE_URL", "");
    const unconfiguredRes = await getHealth();
    expect(unconfiguredRes.status).toBe(503);
    const unconfiguredBody = (await unconfiguredRes.json()) as Record<string, unknown>;
    expect(Object.keys(unconfiguredBody).sort()).toEqual(["status", "timestamp"]);
    expect(unconfiguredBody.status).toBe("degraded");
  });

  it("configures security headers and disables production browser source maps", async () => {
    expect(nextConfig.productionBrowserSourceMaps).toBe(false);
    expect(nextConfig.poweredByHeader).toBe(false);
    const headerRules = await nextConfig.headers?.();
    const globalRule = headerRules?.find((r) => r.source === "/:path*");
    expect(globalRule).toBeDefined();
    const byKey = new Map(globalRule!.headers.map((h) => [h.key, h.value]));
    expect(byKey.get("X-Content-Type-Options")).toBe("nosniff");
    expect(byKey.get("X-Frame-Options")).toBe("DENY");
    expect(byKey.get("Referrer-Policy")).toBe("no-referrer");
    expect(byKey.get("Strict-Transport-Security")).toContain("max-age=");
    expect(byKey.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("includes public/robots.txt disallowing everything", () => {
    const robots = fs.readFileSync(path.resolve(process.cwd(), "public/robots.txt"), "utf8");
    expect(robots).toMatch(/User-agent:\s*\*/i);
    expect(robots).toMatch(/Disallow:\s*\/\s*$/m);
  });
});
