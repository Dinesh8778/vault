import { randomUUID } from "node:crypto";
import { hashSync } from "bcryptjs";
import { describe, expect, it } from "vitest";
import { productionEnvIssues } from "@/lib/production-env";
import { updateTransactionSchema } from "@/lib/validation/transactions";

function fixture() {
  const url = new URL("postgresql://ep-example.region.neon.tech/test?sslmode=require");
  url.username = "test";
  url.password = randomUUID();
  return {
    DIRECT_URL: url.href,
    DATABASE_URL: url.href.replace("ep-example.", "ep-example-pooler."),
    VAULT_SESSION_SECRET: randomUUID(),
    VAULT_PASSWORD_HASH: hashSync(randomUUID(), 4),
  };
}

describe("production configuration", () => {
  it("accepts matching pooled and direct URLs with default login settings", () => {
    expect(productionEnvIssues(fixture())).toEqual([]);
  });

  it("lists missing names without accepting a legacy migration variable", () => {
    expect(productionEnvIssues({ DATABASE_URL_UNPOOLED: fixture().DIRECT_URL })).toEqual([
      "Missing DATABASE_URL", "Missing DIRECT_URL",
      "Missing VAULT_SESSION_SECRET", "Missing VAULT_PASSWORD_HASH",
    ]);
  });

  it("rejects crossed connections, mismatched targets and disabled TLS", () => {
    const env = fixture();
    for (const DIRECT_URL of [
      env.DATABASE_URL, env.DIRECT_URL.replace("example", "other"),
      env.DIRECT_URL.replace("require", "disable"), env.DIRECT_URL + "&schema=other",
    ]) {
      expect(productionEnvIssues({ ...env, DIRECT_URL }).length).toBeGreaterThan(0);
    }
    expect(productionEnvIssues({ ...env, DATABASE_URL: env.DIRECT_URL })).toHaveLength(1);
  });

  it("reports invalid settings and public secrets without logging their values", () => {
    const env = fixture();
    const issues = productionEnvIssues({
      ...env, NEXT_PUBLIC_DIRECT_URL: env.DIRECT_URL, NEXT_PUBLIC_CONFIG: env.DATABASE_URL,
      VAULT_PASSWORD_HASH: "invalid",
      VAULT_SESSION_SECRET: "short", VAULT_LOGIN_RATE_LIMIT_MAX: "0",
      DIRECT_URL: "malformed-" + env.DIRECT_URL,
    });
    expect(issues).toHaveLength(6);
    expect(issues.join(" ")).not.toContain(env.DIRECT_URL);
  });

  it("requires explicit production owner settings without a large request opt-in", () => {
    const env = { ...fixture(), VERCEL_ENV: "production" };
    expect(productionEnvIssues(env)).toEqual(["Missing VAULT_OWNER_NAME", "Missing VAULT_OWNER_INITIALS"]);
    expect(productionEnvIssues({ ...env, VAULT_OWNER_NAME: "Test", VAULT_OWNER_INITIALS: "T" })).toEqual([]);
  });
});

it("preserves omitted transaction fields and supports explicit clearing", () => {
  expect(updateTransactionSchema.parse({ amountPaise: 100 })).toEqual({ amountPaise: 100n });
  expect(updateTransactionSchema.parse({ note: "  " })).toEqual({ note: null });
});
