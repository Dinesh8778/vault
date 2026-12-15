import { createHash, randomBytes } from "node:crypto";
import type { MobileSession } from "@prisma/client";
import type { SessionPayload, SessionVerificationResult } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { getServerEnv } from "@/lib/env";

const ACCESS_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function createCredentials(now: Date) {
  const issuedAt = Math.floor(now.getTime() / 1000) * 1000;
  const accessToken = "vma_" + randomBytes(32).toString("base64url");
  const refreshToken = "vmr_" + randomBytes(32).toString("base64url");
  return {
    accessToken,
    refreshToken,
    record: {
      accessHash: hashToken(accessToken),
      refreshHash: hashToken(refreshToken),
      accessIssuedAt: new Date(issuedAt),
      accessExpiresAt: new Date(issuedAt + ACCESS_TTL_MS),
    },
  };
}

function effectiveAccessExpiry(session: MobileSession): number {
  return Math.min(session.accessExpiresAt.getTime(), session.expiresAt.getTime());
}

function tokenResponse(credentials: ReturnType<typeof createCredentials>, session: MobileSession) {
  const env = getServerEnv();
  return {
    authenticated: true,
    owner: { name: env.VAULT_OWNER_NAME, initials: env.VAULT_OWNER_INITIALS },
    token: credentials.accessToken,
    refreshToken: credentials.refreshToken,
    expiresAt: new Date(effectiveAccessExpiry(session)).toISOString(),
    refreshExpiresAt: session.expiresAt.toISOString(),
  };
}

export async function createMobileSession(now = new Date()) {
  const credentials = createCredentials(now);
  const [, session] = await prisma.$transaction([
    prisma.mobileSession.deleteMany({ where: { expiresAt: { lte: now } } }),
    prisma.mobileSession.create({
      data: {
        ...credentials.record,
        expiresAt: new Date(credentials.record.accessIssuedAt.getTime() + SESSION_TTL_MS),
      },
    }),
  ]);
  return tokenResponse(credentials, session);
}

export async function verifyMobileAccess(
  token: string,
  now = new Date()
): Promise<SessionVerificationResult> {
  const session = await prisma.mobileSession.findUnique({ where: { accessHash: hashToken(token) } });
  if (!session) return { valid: false, reason: "invalid_signature" };

  const expiresAt = effectiveAccessExpiry(session);
  if (expiresAt <= now.getTime()) return { valid: false, reason: "expired" };

  const env = getServerEnv();
  const payload: SessionPayload = {
    sub: "owner",
    name: env.VAULT_OWNER_NAME,
    initials: env.VAULT_OWNER_INITIALS,
    iat: Math.floor(session.accessIssuedAt.getTime() / 1000),
    exp: Math.floor(expiresAt / 1000),
    jti: session.id,
  };
  return { valid: true, payload };
}

export async function rotateMobileSession(refreshToken: string, now = new Date()) {
  const credentials = createCredentials(now);
  const [session] = await prisma.mobileSession.updateManyAndReturn({
    where: { refreshHash: hashToken(refreshToken), expiresAt: { gt: now } },
    data: credentials.record,
  });
  // Match and replace in one statement so a concurrent refresh cannot reuse the credential.
  return session ? tokenResponse(credentials, session) : null;
}

export async function revokeMobileSession(proof: { refreshToken: string } | { sessionId: string }) {
  await prisma.mobileSession.deleteMany({
    where: "refreshToken" in proof ? { refreshHash: hashToken(proof.refreshToken) } : { id: proof.sessionId },
  });
}

export async function mobileRateLimit(
  operation: "login" | "refresh",
  maxAttempts: number,
  windowSeconds: number,
  now = new Date()
): Promise<number> {
  // This single-owner app uses one shared bucket per operation across all instances.
  // An atomic upsert reserves an attempt before any credential check.
  const limit = Math.min(maxAttempts, 2_147_483_646);
  const windowEndsAt = new Date(now.getTime() + windowSeconds * 1000);
  const [bucket] = await prisma.$queryRaw<{ attempts: number; windowEndsAt: Date }[]>`
    INSERT INTO "MobileAuthRateLimit" ("operation", "attempts", "windowEndsAt")
    VALUES (${operation}, 1, ${windowEndsAt})
    ON CONFLICT ("operation") DO UPDATE SET
      "attempts" = CASE WHEN "MobileAuthRateLimit"."windowEndsAt" <= ${now}
        THEN 1 ELSE LEAST("MobileAuthRateLimit"."attempts"::bigint + 1, ${limit}::bigint + 1)::integer END,
      "windowEndsAt" = CASE WHEN "MobileAuthRateLimit"."windowEndsAt" <= ${now}
        THEN EXCLUDED."windowEndsAt" ELSE "MobileAuthRateLimit"."windowEndsAt" END
    RETURNING "attempts", "windowEndsAt"
  `;
  return bucket.attempts > limit
    ? Math.max(1, Math.ceil((bucket.windowEndsAt.getTime() - now.getTime()) / 1000))
    : 0;
}
