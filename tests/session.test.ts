import { describe, expect, it } from "vitest";
import { hashOwnerPassphrase, verifyOwnerPassphrase } from "@/lib/auth/password";
import { LoginRateLimiter } from "@/lib/auth/rate-limit";
import {
  createSessionToken,
  extractTokenFromHeadersAndCookies,
  verifySessionToken,
} from "@/lib/auth/session";

const TEST_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("Owner authentication and session expiration", () => {
  it("creates and verifies a valid session token before expiry", async () => {
    const issuedAt = 1_700_000_000;
    const { token, payload } = await createSessionToken({
      secret: TEST_SECRET,
      name: "Dinesh",
      initials: "DK",
      ttlSeconds: 3600,
      nowSeconds: issuedAt,
    });

    expect(payload.exp).toBe(issuedAt + 3600);

    const verified = await verifySessionToken(token, TEST_SECRET, issuedAt + 1800);
    expect(verified.valid).toBe(true);
    if (verified.valid) {
      expect(verified.payload.sub).toBe("owner");
      expect(verified.payload.name).toBe("Dinesh");
      expect(verified.payload.initials).toBe("DK");
    }
  });

  it("rejects an expired session token at or after exp", async () => {
    const issuedAt = 1_700_000_000;
    const { token } = await createSessionToken({
      secret: TEST_SECRET,
      name: "Dinesh",
      initials: "DK",
      ttlSeconds: 60,
      nowSeconds: issuedAt,
    });

    const atExpiry = await verifySessionToken(token, TEST_SECRET, issuedAt + 60);
    expect(atExpiry).toEqual({ valid: false, reason: "expired" });

    const afterExpiry = await verifySessionToken(token, TEST_SECRET, issuedAt + 120);
    expect(afterExpiry).toEqual({ valid: false, reason: "expired" });
  });

  it("rejects tampered or wrongly signed tokens", async () => {
    const { token } = await createSessionToken({
      secret: TEST_SECRET,
      name: "Dinesh",
      initials: "DK",
      ttlSeconds: 3600,
      nowSeconds: 1_700_000_000,
    });

    const tampered = `${token.slice(0, -4)}aaaa`;
    const wrongSig = await verifySessionToken(tampered, TEST_SECRET, 1_700_000_010);
    expect(wrongSig).toEqual({ valid: false, reason: "invalid_signature" });

    const wrongSecret = await verifySessionToken(
      token,
      "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
      1_700_000_010
    );
    expect(wrongSecret).toEqual({ valid: false, reason: "invalid_signature" });
  });

  it("prefers Authorization Bearer token over cookie token for mobile-ready APIs", () => {
    const bearerPreferred = extractTokenFromHeadersAndCookies({
      authorizationHeader: "Bearer mobile-jwt-token",
      cookieToken: "web-cookie-token",
    });
    expect(bearerPreferred).toEqual({ token: "mobile-jwt-token", source: "bearer" });

    const cookieFallback = extractTokenFromHeadersAndCookies({
      authorizationHeader: null,
      cookieToken: "web-cookie-token",
    });
    expect(cookieFallback).toEqual({ token: "web-cookie-token", source: "cookie" });
  });

  it("hashes and verifies owner passphrase using bcrypt", async () => {
    const hash = await hashOwnerPassphrase("vault-test-passphrase");
    expect(hash.startsWith("$2")).toBe(true);
    await expect(verifyOwnerPassphrase("vault-test-passphrase", hash)).resolves.toBe(true);
    await expect(verifyOwnerPassphrase("wrong-passphrase", hash)).resolves.toBe(false);
  });

  it("enforces login rate limiting and resets after window or success", () => {
    const limiter = new LoginRateLimiter(new Map());
    const key = "ip:127.0.0.1";
    const start = 1_000_000;

    expect(limiter.check(key, 3, 60, start).allowed).toBe(true);
    limiter.recordFailure(key, 3, 60, start);
    limiter.recordFailure(key, 3, 60, start + 1000);
    const third = limiter.recordFailure(key, 3, 60, start + 2000);

    expect(third.allowed).toBe(false);
    expect(third.retryAfterSeconds).toBeGreaterThan(0);

    // Window expires after 60s
    expect(limiter.check(key, 3, 60, start + 61_000).allowed).toBe(true);

    // Explicit reset clears bucket
    limiter.recordFailure(key, 3, 60, start + 70_000);
    limiter.reset(key);
    expect(limiter.check(key, 3, 60, start + 71_000).remaining).toBe(3);
  });
});
