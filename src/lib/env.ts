import { z } from "zod";

const serverEnvSchema = z.object({
  DATABASE_URL: z.string().min(1).optional(),
  DATABASE_URL_UNPOOLED: z.string().min(1).optional(),
  NEON_BRANCH: z.string().min(1).optional(),
  NEON_BRANCH_ID: z.string().min(1).optional(),
  NEON_FUNCTION_HOST_SUFFIX: z.string().min(1).optional(),
  VAULT_OWNER_NAME: z.string().min(1).default("Dinesh"),
  VAULT_OWNER_INITIALS: z.string().min(1).max(4).default("DK"),
  VAULT_PASSWORD_HASH: z.string().optional(),
  VAULT_SESSION_SECRET: z.string().optional(),
  VAULT_SESSION_TTL_SECONDS: z.coerce.number().int().positive().default(60 * 60 * 24 * 7),
  VAULT_LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
  VAULT_LOGIN_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(900),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function getServerEnv(): ServerEnv {
  return serverEnvSchema.parse(process.env);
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
