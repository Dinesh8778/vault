import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { createTransactionSchema } from "../src/lib/validation/transactions";

// Run with VAULT_TEST_PASSPHRASE and optional VAULT_TEST_BASE_URL in the environment.
// A loopback backend can still point at production: configure its database as dev first.
export async function main() {
  async function step(label: string, check: () => Promise<void>) {
    try {
      await check();
      console.log(`PASS ${label}`);
      return true;
    } catch {
      // Do not echo response bodies or errors that could contain credentials.
      console.log(`FAIL ${label}`);
      process.exitCode = 1;
      return false;
    }
  }

  let base: URL;
  let passphrase: string;
  try {
    assert.equal(process.argv.length, 2, "Use environment variables, not arguments.");
    base = new URL(process.env.VAULT_TEST_BASE_URL ?? "http://localhost:3000");
    assert(["http:", "https:"].includes(base.protocol));
    assert(["localhost", "127.0.0.1"].includes(base.hostname));
    assert(!base.username && !base.password && !base.search && !base.hash && base.pathname === "/");
    passphrase = process.env.VAULT_TEST_PASSPHRASE ?? "";
    assert(passphrase.length > 0);
  } catch {
    console.log("FAIL configuration: require a localhost/127.0.0.1 origin and VAULT_TEST_PASSPHRASE; no arguments accepted.");
    process.exitCode = 1;
    return;
  }

  let token: string | undefined;
  async function request(path: string, method = "GET", body?: object): Promise<unknown> {
    const response = await fetch(new URL(path, base), {
      method,
      headers: {
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    assert(response.ok);
    return response.json();
  }

  if (!await step("mobile login", async () => {
    const login = z.object({ authenticated: z.literal(true), token: z.string().min(1) })
      .parse(await request("/api/auth/login", "POST", { clientType: "mobile", passphrase }));
    token = login.token;
  })) return;

  const created = new Set<string>();
  let accountId: string | undefined;
  const note = "idempotency test";
  const makeBody = () => {
    assert(accountId);
    const body = { clientRequestId: randomUUID(), type: "EXPENSE", amountRupees: "1.00",
      accountId, occurredAt: new Date().toISOString(), note };
    createTransactionSchema.parse(body);
    return body;
  };
  async function create(body: ReturnType<typeof makeBody>) {
    const result = z.object({ transaction: z.object({ id: z.string().min(1) }) })
      .parse(await request("/api/transactions", "POST", body));
    created.add(result.transaction.id);
    return result.transaction.id;
  }

  try {
    await step("1. first active account", async () => {
      const result = z.object({ accounts: z.array(z.object({ id: z.string().min(1), isActive: z.boolean() })) })
        .parse(await request("/api/accounts?view=options"));
      accountId = result.accounts.find((account) => account.isActive)?.id;
      assert(accountId);
    });
    await step("2. sequential requests return the same transaction", async () => {
      const body = makeBody();
      const first = await create(body);
      assert.equal(await create(body), first);
    });
    await step("3. concurrent requests both succeed with the same transaction", async () => {
      const body = makeBody();
      // Wait for both outcomes before cleanup, including when one request fails.
      const results = await Promise.all([create(body), create(body)].map(async (pending) => {
        try { return await pending; } catch { return undefined; }
      }));
      assert(results[0] && results[1]);
      assert.equal(results[0], results[1]);
    });
    await step("4. exactly two listed rows carry the test note", async () => {
      const matches = new Set<string>();
      const cursors = new Set<string>();
      let cursor: string | null = null;
      do {
        const query = new URLSearchParams({ limit: "200" });
        if (cursor) query.set("cursor", cursor);
        const page = z.object({ transactions: z.array(z.object({ id: z.string().min(1), note: z.string().nullable() })),
          nextCursor: z.string().min(1).nullable() }).parse(await request(`/api/transactions?${query}`));
        for (const row of page.transactions) if (row.note === note) {
          assert(!matches.has(row.id));
          matches.add(row.id);
        }
        cursor = page.nextCursor;
        if (cursor) { assert(!cursors.has(cursor)); cursors.add(cursor); }
      } while (cursor);
      assert.equal(matches.size, 2);
      assert.equal(created.size, 2);
      assert.deepEqual(matches, created);
    });
  } finally {
    await step("5. soft-delete test transactions", async () => {
      let deleted = 0;
      // Only delete IDs returned by this run, never older rows with the same note.
      for (const id of created) {
        try {
          const result = z.object({ id: z.string(), isDeleted: z.literal(true) })
            .parse(await request(`/api/transactions/${encodeURIComponent(id)}`, "DELETE"));
          assert.equal(result.id, id);
          deleted++;
        } catch { /* Continue cleaning up the remaining known test rows. */ }
      }
      assert.equal(deleted, created.size);
      assert.equal(deleted, 2);
    });
    await step("mobile logout", async () => {
      z.object({ authenticated: z.literal(false) }).parse(await request("/api/auth/logout", "POST"));
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch(() => { console.log("FAIL unexpected error"); process.exitCode = 1; });
}
