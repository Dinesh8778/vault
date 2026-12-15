import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { requireApiAuth } from "@/lib/auth/middleware";
import { verifyOwnerPassphrase, hashOwnerPassphrase } from "@/lib/auth/password";
import { LoginRateLimiter } from "@/lib/auth/rate-limit";
import {
  createSessionToken,
  verifySessionToken,
} from "@/lib/auth/session";
import { proxy } from "@/proxy";
import {
  computeAccountBalanceBreakdown,
  computeDailySpendSeries,
  computeLedgerTotals,
} from "@/services/balance";
import { createIsolatedPgLiteDatabase } from "./helpers/pglite-import-gateway";

describe("Phase 6 Security & Soft-Deletion Audit", () => {
  it("enforces password hashing, session expiry, tamper detection, and rate limiting", async () => {
    const passphrase = crypto.randomUUID();
    const hash = await hashOwnerPassphrase(passphrase);
    expect(hash).not.toBe(passphrase);
    expect(await verifyOwnerPassphrase(passphrase, hash)).toBe(true);
    expect(await verifyOwnerPassphrase("wrong-passphrase", hash)).toBe(false);

    const secret = "a-very-long-test-session-secret-key-32-chars-minimum";
    const { token } = await createSessionToken({
      name: "Dinesh",
      initials: "DK",
      secret,
      ttlSeconds: 60,
      nowSeconds: 1000,
    });

    const validCheck = await verifySessionToken(token, secret, 1030);
    expect(validCheck.valid).toBe(true);

    const expiredCheck = await verifySessionToken(token, secret, 1061);
    expect(expiredCheck.valid).toBe(false);
    if (!expiredCheck.valid) {
      expect(expiredCheck.reason).toBe("expired");
    }

    const tamperedToken = `${token.slice(0, -4)}xxxx`;
    const tamperedCheck = await verifySessionToken(tamperedToken, secret, 1030);
    expect(tamperedCheck.valid).toBe(false);

    const limiter = new LoginRateLimiter(new Map());
    for (let i = 0; i < 5; i += 1) {
      expect(limiter.check("ip:test", 5, 300, 10_000).allowed).toBe(true);
      limiter.recordFailure("ip:test", 5, 300, 10_000 + i * 100);
    }
    const blocked = limiter.check("ip:test", 5, 300, 11_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    // Resets after window elapses
    expect(limiter.check("ip:test", 5, 300, 320_000).allowed).toBe(true);
  });

  it("blocks unauthenticated requests on all financial API routes and pages", async () => {
    const prevSecret = process.env.VAULT_SESSION_SECRET;
    process.env.VAULT_SESSION_SECRET =
      "test-session-secret-minimum-32-characters-long-1234";

    try {
      const protectedApiPaths = [
        "/api/overview",
        "/api/transactions",
        "/api/transactions/export",
        "/api/accounts",
        "/api/accounts/acc_1/adjustments",
        "/api/categories",
        "/api/people",
        "/api/settlements",
        "/api/trips",
        "/api/settings/vault",
        "/api/reconciliation",
        "/api/merge/review",
      ];

      for (const apiPath of protectedApiPaths) {
        const req = new NextRequest(`http://localhost:3000${apiPath}`);
        const res = await proxy(req);
        expect(res.status).toBe(401);

        const middlewareAuth = await requireApiAuth(req);
        expect(middlewareAuth.ok).toBe(false);
        if (!middlewareAuth.ok) {
          expect(middlewareAuth.response.status).toBe(401);
        }
      }

      // Unauthenticated protected page must redirect to /login
      const pageReq = new NextRequest("http://localhost:3000/transactions");
      const pageRes = await proxy(pageReq);
      expect(pageRes.status).toBe(307);
      expect(pageRes.headers.get("location")).toContain("/login");

      // Public /api/health passes without auth
      const healthReq = new NextRequest("http://localhost:3000/api/health");
      const healthRes = await proxy(healthReq);
      expect(healthRes.status).toBe(200);
    } finally {
      if (prevSecret === undefined) {
        delete process.env.VAULT_SESSION_SECRET;
      } else {
        process.env.VAULT_SESSION_SECRET = prevSecret;
      }
    }
  });

  it("never exposes DB URLs, session secrets, password hashes, or Prisma in client components or NEXT_PUBLIC vars", () => {
    const srcDir = path.resolve(process.cwd(), "src");

    function walk(dir: string): string[] {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(full));
        else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
          out.push(full);
        }
      }
      return out;
    }

    const files = walk(srcDir);
    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      expect(content).not.toMatch(/NEXT_PUBLIC_.*(DATABASE_URL|DIRECT_URL)/);
      expect(content).not.toMatch(/NEXT_PUBLIC_.*SECRET/);
      expect(content).not.toMatch(/NEXT_PUBLIC_.*PASSWORD/);

      if (content.includes('"use client"') || content.includes("'use client'")) {
        expect(content).not.toMatch(/@\/lib\/db/);
        expect(content).not.toMatch(/@\/lib\/env/);
        expect(content).not.toContain("DATABASE_URL");
        expect(content).not.toContain("DIRECT_URL");
        expect(content).not.toContain("VAULT_SESSION_SECRET");
        expect(content).not.toContain("VAULT_PASSWORD_HASH");
      }
    }
  });

  it("strictly excludes soft-deleted transactions from balances, totals, spend series, and shares", async () => {
    const db = await createIsolatedPgLiteDatabase();
    try {
      const accId = (
        await db.query<{ id: string }>(`SELECT "id" FROM "Account" WHERE "name" = 'SBI'`)
      ).rows[0].id;
      const catId = (
        await db.query<{ id: string }>(`SELECT "id" FROM "Category" WHERE "slug" = 'food'`)
      ).rows[0].id;
      const personId = crypto.randomUUID();
      await db.query(
        `INSERT INTO "Person" ("id", "name", "updatedAt") VALUES ($1, 'TestFriend', NOW())`,
        [personId]
      );

      const activeTxId = crypto.randomUUID();
      const deletedTxId = crypto.randomUUID();

      await db.query(
        `INSERT INTO "Transaction" ("id", "type", "amountPaise", "occurredAt", "accountId", "categoryId", "note", "isDeleted", "updatedAt")
         VALUES ($1, 'EXPENSE', 20000, '2026-12-05T12:00:00Z', $2, $3, 'Active dinner', false, NOW())`,
        [activeTxId, accId, catId]
      );
      await db.query(
        `INSERT INTO "Transaction" ("id", "type", "amountPaise", "mySharePaise", "isShared", "occurredAt", "accountId", "categoryId", "note", "isDeleted", "deletedAt", "updatedAt")
         VALUES ($1, 'EXPENSE', 99900, 49950, true, '2026-12-06T12:00:00Z', $2, $3, 'Deleted expense', true, NOW(), NOW())`,
        [deletedTxId, accId, catId]
      );
      await db.query(
        `INSERT INTO "TransactionShare" ("id", "transactionId", "personId", "amountPaise", "updatedAt")
         VALUES ($1, $2, $3, 49950, NOW())`,
        [crypto.randomUUID(), deletedTxId, personId]
      );

      const allTxs = (
        await db.query<{
          id: string;
          type: "EXPENSE" | "INCOME" | "TRANSFER";
          amountPaise: string;
          mySharePaise: string | null;
          isShared: boolean;
          accountId: string | null;
          toAccountId: string | null;
          occurredAt: Date;
          isDeleted: boolean;
        }>(
          `SELECT "id", "type", "amountPaise"::text, "mySharePaise"::text, "isShared", "accountId", "toAccountId", "occurredAt", "isDeleted" FROM "Transaction"`
        )
      ).rows.map((r) => ({
        ...r,
        amountPaise: BigInt(r.amountPaise),
        mySharePaise: r.mySharePaise !== null ? BigInt(r.mySharePaise) : null,
      }));

      const breakdown = computeAccountBalanceBreakdown(
        { id: accId, openingBalancePaise: 0n },
        allTxs,
        [],
        []
      );
      expect(breakdown.expensePaise).toBe(20000n);
      expect(breakdown.balancePaise).toBe(-20000n);
      expect(breakdown.transactionCount).toBe(1);

      const totals = computeLedgerTotals(allTxs);
      expect(totals.totalExpensePaise).toBe(20000n);
      expect(totals.transactionCount).toBe(1);

      const series = computeDailySpendSeries(allTxs, 2026, 12);
      expect(series.find((p) => p.day === 5)?.amountPaise).toBe(20000n);
      expect(series.find((p) => p.day === 6)?.amountPaise).toBe(0n);

      const activeShares = await db.query<{ id: string }>(
        `SELECT sh."id"
         FROM "TransactionShare" sh
         JOIN "Transaction" t ON t."id" = sh."transactionId"
         WHERE t."isDeleted" = false`
      );
      expect(activeShares.rows).toHaveLength(0);
    } finally {
      await db.close();
    }
  });

  it("walks every route handler under src/app/api and returns 401 without a session (except public and credential-exchange routes)", async () => {
    const prevSecret = process.env.VAULT_SESSION_SECRET;
    process.env.VAULT_SESSION_SECRET =
      "test-session-secret-minimum-32-characters-long-1234";

    const publicAndCredentialRoutes = new Set([
      "/api/health",
      "/api/auth/login",
      "/api/auth/mobile/refresh",
      "/api/auth/mobile/logout",
    ]);

    try {
      const routeModules = import.meta.glob<Record<string, unknown>>(
        "../src/app/api/**/route.ts",
        { eager: true }
      );
      const httpMethods = ["GET", "POST", "PATCH", "PUT", "DELETE"] as const;
      const checkedRoutes: string[] = [];

      for (const [relativeFile, mod] of Object.entries(routeModules).sort(([a], [b]) =>
        a.localeCompare(b)
      )) {
        const apiPath =
          "/" +
          relativeFile
            .replace(/^\.\.\/src\/app\//, "")
            .replace(/\/route\.ts$/, "")
            .replace(/\[([^\]]+)\]/g, "test-$1");

        if (publicAndCredentialRoutes.has(apiPath)) {
          continue;
        }

        const methodsForFile = httpMethods.filter(
          (method) => typeof mod[method] === "function"
        );
        expect(methodsForFile.length).toBeGreaterThan(0);

        for (const method of methodsForFile) {
          const handler = mod[method] as (
            request: NextRequest,
            context: { params: Promise<{ id: string; personId: string }> }
          ) => Promise<Response>;

          const req = new NextRequest(`http://localhost:3000${apiPath}`, {
            method,
          });
          const res = await handler(req, {
            params: Promise.resolve({ id: "missing-id", personId: "missing-person" }),
          });
          expect(
            res.status,
            `${method} ${apiPath} (${relativeFile}) must return 401 without a session`
          ).toBe(401);

          const proxyRes = await proxy(req);
          expect(
            proxyRes.status,
            `proxy ${method} ${apiPath} must return 401 without a session`
          ).toBe(401);

          checkedRoutes.push(`${method} ${apiPath}`);
        }
      }

      expect(checkedRoutes.length).toBeGreaterThanOrEqual(30);
    } finally {
      if (prevSecret === undefined) {
        delete process.env.VAULT_SESSION_SECRET;
      } else {
        process.env.VAULT_SESSION_SECRET = prevSecret;
      }
    }
  });

  it("returns clean 4xx JSON errors with zero stack traces for malformed bodies on every POST and PATCH route", async () => {
    const prevSecret = process.env.VAULT_SESSION_SECRET;
    const testSecret = "test-session-secret-minimum-32-characters-long-1234";
    process.env.VAULT_SESSION_SECRET = testSecret;

    try {
      const { token } = await createSessionToken({
        name: "Dinesh",
        initials: "DK",
        secret: testSecret,
        ttlSeconds: 300,
      });

      const routeModules = import.meta.glob<Record<string, unknown>>(
        "../src/app/api/**/route.ts",
        { eager: true }
      );
      const checkedPayloads: string[] = [];

      for (const [relativeFile, mod] of Object.entries(routeModules).sort(([a], [b]) =>
        a.localeCompare(b)
      )) {
        const apiPath =
          "/" +
          relativeFile
            .replace(/^\.\.\/src\/app\//, "")
            .replace(/\/route\.ts$/, "")
            .replace(/\[([^\]]+)\]/g, "test-$1");

        // Logout takes no JSON body
        if (apiPath === "/api/auth/logout") continue;

        for (const method of ["POST", "PATCH"] as const) {
          if (typeof mod[method] !== "function") continue;
          const handler = mod[method] as (
            request: NextRequest,
            context: { params: Promise<{ id: string; personId: string }> }
          ) => Promise<Response>;

          // Case 1: invalid JSON syntax
          const badJsonReq = new NextRequest(`http://localhost:3000${apiPath}`, {
            method,
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
              "x-forwarded-for": `198.51.100.${checkedPayloads.length + 1}`,
            },
            body: "{malformed-json",
          });
          const badJsonRes = await handler(badJsonReq, {
            params: Promise.resolve({ id: "missing-id", personId: "missing-person" }),
          });
          expect(badJsonRes.status, `${method} ${apiPath} malformed JSON`).toBe(400);
          const badJsonText = await badJsonRes.text();
          expect(badJsonText).not.toMatch(/\bat\s+[^\s]+:\d+:\d+/);
          expect(badJsonText.toLowerCase()).not.toContain('"stack"');
          const badJsonParsed = JSON.parse(badJsonText) as {
            error?: { code?: string; message?: string };
          };
          expect(badJsonParsed.error?.code).toBe("INVALID_JSON");

          // Case 2: empty JSON object
          const emptyBodyReq = new NextRequest(`http://localhost:3000${apiPath}`, {
            method,
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
              "x-forwarded-for": `198.51.100.${checkedPayloads.length + 100}`,
            },
            body: "{}",
          });
          const emptyBodyRes = await handler(emptyBodyReq, {
            params: Promise.resolve({ id: "missing-id", personId: "missing-person" }),
          });
          expect(
            emptyBodyRes.status,
            `${method} ${apiPath} empty {} must be 4xx`
          ).toBeGreaterThanOrEqual(400);
          expect(
            emptyBodyRes.status,
            `${method} ${apiPath} empty {} must not be 5xx`
          ).toBeLessThan(500);
          const emptyText = await emptyBodyRes.text();
          expect(emptyText).not.toMatch(/\bat\s+[^\s]+:\d+:\d+/);
          expect(emptyText.toLowerCase()).not.toContain('"stack"');

          // Case 3: valid JSON with invalid types/structure
          const invalidSchemaReq = new NextRequest(`http://localhost:3000${apiPath}`, {
            method,
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
              "x-forwarded-for": `198.51.100.${checkedPayloads.length + 50}`,
            },
            body: JSON.stringify({
              type: 99999,
              amountPaise: "not-a-number",
              amountRupees: -999,
              name: 123,
              action: "INVALID_ACTION",
              monthlyReserveRupees: "invalid",
              passphrase: 123,
              unexpectedField: true,
            }),
          });
          const invalidSchemaRes = await handler(invalidSchemaReq, {
            params: Promise.resolve({ id: "missing-id", personId: "missing-person" }),
          });
          expect(
            invalidSchemaRes.status,
            `${method} ${apiPath} invalid body must be 4xx`
          ).toBeGreaterThanOrEqual(400);
          expect(
            invalidSchemaRes.status,
            `${method} ${apiPath} invalid body must not be 5xx`
          ).toBeLessThan(500);
          const schemaText = await invalidSchemaRes.text();
          expect(schemaText).not.toMatch(/\bat\s+[^\s]+:\d+:\d+/);
          expect(schemaText.toLowerCase()).not.toContain('"stack"');
          const schemaParsed = JSON.parse(schemaText) as {
            error?: { code?: string; message?: string };
          };
          expect(typeof schemaParsed.error?.message).toBe("string");

          checkedPayloads.push(`${method} ${apiPath}`);
        }
      }

      expect(checkedPayloads.length).toBeGreaterThanOrEqual(14);
    } finally {
      if (prevSecret === undefined) {
        delete process.env.VAULT_SESSION_SECRET;
      } else {
        process.env.VAULT_SESSION_SECRET = prevSecret;
      }
    }
  });
});
