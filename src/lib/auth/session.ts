export const SESSION_COOKIE_NAME = "vault_session";

export interface SessionPayload {
  sub: "owner";
  name: string;
  initials: string;
  iat: number;
  exp: number;
  jti: string;
}

export type SessionVerificationResult =
  | { valid: true; payload: SessionPayload }
  | {
      valid: false;
      reason: "missing" | "malformed" | "invalid_signature" | "expired";
    };

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function createSessionToken(options: {
  secret: string;
  name: string;
  initials: string;
  ttlSeconds: number;
  nowSeconds?: number;
}): Promise<{ token: string; payload: SessionPayload; expiresAt: Date }> {
  const { secret, name, initials, ttlSeconds } = options;
  if (!secret || secret.length < 32) {
    throw new Error("Session secret must be at least 32 characters.");
  }
  if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
    throw new Error("Session TTL must be a positive integer.");
  }

  const iat = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const exp = iat + ttlSeconds;
  const payload: SessionPayload = {
    sub: "owner",
    name,
    initials,
    iat,
    exp,
    jti: crypto.randomUUID(),
  };

  const headerPart = toBase64Url(textEncoder.encode(JSON.stringify({ alg: "HS256", typ: "VLT" })));
  const payloadPart = toBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const signingInput = `${headerPart}.${payloadPart}`;

  const key = await importHmacKey(secret);
  const signatureBuffer = await crypto.subtle.sign("HMAC", key, textEncoder.encode(signingInput));
  const signaturePart = toBase64Url(new Uint8Array(signatureBuffer));

  return {
    token: `${signingInput}.${signaturePart}`,
    payload,
    expiresAt: new Date(exp * 1000),
  };
}

export async function verifySessionToken(
  token: string | undefined | null,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): Promise<SessionVerificationResult> {
  if (!token) {
    return { valid: false, reason: "missing" };
  }
  if (!secret || secret.length < 32) {
    return { valid: false, reason: "invalid_signature" };
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return { valid: false, reason: "malformed" };
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  const signatureBytes = fromBase64Url(signaturePart);
  const payloadBytes = fromBase64Url(payloadPart);
  if (!signatureBytes || !payloadBytes) {
    return { valid: false, reason: "malformed" };
  }

  const signingInput = `${headerPart}.${payloadPart}`;
  const key = await importHmacKey(secret);
  const expectedBuffer = await crypto.subtle.sign("HMAC", key, textEncoder.encode(signingInput));
  const expectedBytes = new Uint8Array(expectedBuffer);

  if (!constantTimeEqual(signatureBytes, expectedBytes)) {
    return { valid: false, reason: "invalid_signature" };
  }

  try {
    const parsed = JSON.parse(textDecoder.decode(payloadBytes)) as Partial<SessionPayload>;
    if (
      parsed.sub !== "owner" ||
      typeof parsed.name !== "string" ||
      typeof parsed.initials !== "string" ||
      typeof parsed.iat !== "number" ||
      typeof parsed.exp !== "number" ||
      typeof parsed.jti !== "string"
    ) {
      return { valid: false, reason: "malformed" };
    }

    if (nowSeconds >= parsed.exp) {
      return { valid: false, reason: "expired" };
    }

    return { valid: true, payload: parsed as SessionPayload };
  } catch {
    return { valid: false, reason: "malformed" };
  }
}

export function extractTokenFromHeadersAndCookies(options: {
  authorizationHeader?: string | null;
  cookieToken?: string | null;
}): { token: string; source: "bearer" | "cookie" } | null {
  const { authorizationHeader, cookieToken } = options;

  if (authorizationHeader) {
    const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
    if (match?.[1]) {
      return { token: match[1].trim(), source: "bearer" };
    }
  }

  if (cookieToken) {
    return { token: cookieToken, source: "cookie" };
  }

  return null;
}
