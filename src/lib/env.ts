import { z } from "zod";

const serverEnvSchema = z.object({
  VAULT_OWNER_NAME: z.string().min(1).default("Dinesh"),
  VAULT_OWNER_INITIALS: z.string().min(1).max(4).default("DK"),
  VAULT_SESSION_TTL_SECONDS: z.coerce.number().int().positive().default(60 * 60 * 24 * 7),
  VAULT_LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
  VAULT_LOGIN_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(900),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function getServerEnv(env: Record<string, string | undefined> = process.env): ServerEnv {
  const options = Object.fromEntries(
    Object.keys(serverEnvSchema.shape).map((key) => [key, env[key] || undefined])
  );
  return serverEnvSchema.parse(options);
}

export function getRequiredSessionSecret(): string {
  const secret = process.env.VAULT_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "VAULT_SESSION_SECRET is missing or shorter than 32 characters. Check .env.example."
    );
  }
  return secret;
}

export function getRequiredPasswordHash(): string {
  const hash = process.env.VAULT_PASSWORD_HASH?.replace(/\\\$/g, "$");
  if (!hash) {
    throw new Error(
      "VAULT_PASSWORD_HASH is not configured. Generate a bcrypt hash and set it in .env."
    );
  }
  return hash;
}
