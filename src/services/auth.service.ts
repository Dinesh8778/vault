import {
  getRequiredPasswordHash,
  getRequiredSessionSecret,
  getServerEnv,
} from "@/lib/env";
import { verifyOwnerPassphrase } from "@/lib/auth/password";
import { loginRateLimiter } from "@/lib/auth/rate-limit";
import { createSessionToken, type SessionPayload } from "@/lib/auth/session";

export type LoginResult =
  | {
      ok: true;
      token: string;
      expiresAt: string;
      session: SessionPayload;
      clientType: "web" | "mobile";
    }
  | {
      ok: false;
      status: 401 | 429 | 500;
      code: string;
      message: string;
      retryAfterSeconds?: number;
    };

export async function loginOwner(params: {
  passphrase: string;
  clientType: "web" | "mobile";
  clientIdentifier: string;
}): Promise<LoginResult> {
  const env = getServerEnv();
  let secret: string;
  let passwordHash: string;

  try {
    secret = getRequiredSessionSecret();
    passwordHash = getRequiredPasswordHash();
  } catch (error) {
    return {
      ok: false,
      status: 500,
      code: "AUTH_NOT_CONFIGURED",
      message:
        error instanceof Error
          ? error.message
          : "Owner authentication environment variables are missing.",
    };
  }

  const rateStatus = loginRateLimiter.check(
    params.clientIdentifier,
    env.VAULT_LOGIN_RATE_LIMIT_MAX,
    env.VAULT_LOGIN_RATE_LIMIT_WINDOW_SECONDS
  );

  if (!rateStatus.allowed) {
    return {
      ok: false,
      status: 429,
      code: "RATE_LIMITED",
      message: `Too many unlock attempts. Try again in ${rateStatus.retryAfterSeconds} seconds.`,
      retryAfterSeconds: rateStatus.retryAfterSeconds,
    };
  }

  const valid = await verifyOwnerPassphrase(params.passphrase, passwordHash);
  if (!valid) {
    const failureStatus = loginRateLimiter.recordFailure(
      params.clientIdentifier,
      env.VAULT_LOGIN_RATE_LIMIT_MAX,
      env.VAULT_LOGIN_RATE_LIMIT_WINDOW_SECONDS
    );

    if (!failureStatus.allowed) {
      return {
        ok: false,
        status: 429,
        code: "RATE_LIMITED",
        message: `Too many unlock attempts. Try again in ${failureStatus.retryAfterSeconds} seconds.`,
        retryAfterSeconds: failureStatus.retryAfterSeconds,
      };
    }

    return {
      ok: false,
      status: 401,
      code: "INVALID_PASSPHRASE",
      message: "Incorrect passphrase.",
    };
  }

  loginRateLimiter.reset(params.clientIdentifier);

  const created = await createSessionToken({
    secret,
    name: env.VAULT_OWNER_NAME,
    initials: env.VAULT_OWNER_INITIALS,
    ttlSeconds: env.VAULT_SESSION_TTL_SECONDS,
  });

  return {
    ok: true,
    token: created.token,
    expiresAt: created.expiresAt.toISOString(),
    session: created.payload,
    clientType: params.clientType,
  };
}
