interface RateLimitBucket {
  attempts: number;
  windowStartMs: number;
}

export interface RateLimitStatus {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

const globalForRateLimit = globalThis as unknown as {
  vaultLoginAttempts?: Map<string, RateLimitBucket>;
};

const attemptsStore =
  globalForRateLimit.vaultLoginAttempts ?? new Map<string, RateLimitBucket>();

if (!globalForRateLimit.vaultLoginAttempts) {
  globalForRateLimit.vaultLoginAttempts = attemptsStore;
}

export class LoginRateLimiter {
  constructor(
    private readonly store: Map<string, RateLimitBucket> = attemptsStore
  ) {}

  check(
    key: string,
    maxAttempts: number,
    windowSeconds: number,
    nowMs: number = Date.now()
  ): RateLimitStatus {
    const windowMs = windowSeconds * 1000;
    const bucket = this.store.get(key);

    if (!bucket || nowMs - bucket.windowStartMs >= windowMs) {
      return {
        allowed: true,
        remaining: maxAttempts,
        retryAfterSeconds: 0,
      };
    }

    if (bucket.attempts >= maxAttempts) {
      const retryAfterMs = Math.max(0, windowMs - (nowMs - bucket.windowStartMs));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    return {
      allowed: true,
      remaining: Math.max(0, maxAttempts - bucket.attempts),
      retryAfterSeconds: 0,
    };
  }

  recordFailure(
    key: string,
    maxAttempts: number,
    windowSeconds: number,
    nowMs: number = Date.now()
  ): RateLimitStatus {
    const windowMs = windowSeconds * 1000;
    const existing = this.store.get(key);

    if (!existing || nowMs - existing.windowStartMs >= windowMs) {
      this.store.set(key, { attempts: 1, windowStartMs: nowMs });
    } else {
      this.store.set(key, {
        attempts: existing.attempts + 1,
        windowStartMs: existing.windowStartMs,
      });
    }

    return this.check(key, maxAttempts, windowSeconds, nowMs);
  }

  reset(key: string): void {
    this.store.delete(key);
  }
}

export const loginRateLimiter = new LoginRateLimiter();

export function getClientIdentifier(headers: Headers): string {
  const forwardedFor = headers.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first) return `ip:${first}`;
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return `ip:${realIp}`;
  return "ip:local";
}
