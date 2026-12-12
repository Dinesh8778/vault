import { ZodError } from "zod";
import { getServerEnv } from "./env";

type Environment = Record<string, string | undefined>;

// Only return key names and fixed messages. URL parser errors can contain credentials.
export function productionEnvIssues(env: Environment): string[] {
  const issues: string[] = [];
  const credentials = [env.DATABASE_URL, env.DIRECT_URL, env.VAULT_SESSION_SECRET, env.VAULT_PASSWORD_HASH];
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith("NEXT_PUBLIC_")) continue;
    if (/(DATABASE|DIRECT_URL|POSTGRES|SECRET|PASSWORD|TOKEN|API_KEY|PRIVATE_KEY)/i.test(key) ||
        (value && credentials.some((secret) => secret && value.includes(secret)))) {
      issues.push("Remove public credential variable " + key);
    }
  }

  function connection(key: "DATABASE_URL" | "DIRECT_URL") {
    const value = env[key];
    if (!value?.trim()) {
      issues.push("Missing " + key);
      return;
    }
    const url = URL.parse(value);
    if (!url || !["postgresql:", "postgres:"].includes(url.protocol) ||
        !url.hostname.endsWith(".neon.tech") || !url.username || !url.password ||
        url.pathname.length < 2 || !["require", "verify-full"].includes(url.searchParams.get("sslmode") ?? "")) {
      issues.push("Invalid Neon connection or TLS settings for " + key);
      return;
    }
    if (url.hostname.includes("-pooler.") !== (key === "DATABASE_URL")) {
      issues.push("Incorrect pooling mode for " + key);
    }
    return url;
  }

  const runtime = connection("DATABASE_URL");
  const direct = connection("DIRECT_URL");
  if (runtime && direct && (
    runtime.hostname.replace("-pooler.", ".") !== direct.hostname ||
    runtime.port !== direct.port || runtime.pathname !== direct.pathname ||
    (runtime.searchParams.get("schema") ?? "public") !== (direct.searchParams.get("schema") ?? "public")
  )) {
    issues.push("DATABASE_URL and DIRECT_URL must target the same branch, database and schema");
  }

  const secret = env.VAULT_SESSION_SECRET?.trim();
  if (!secret) issues.push("Missing VAULT_SESSION_SECRET");
  else if (secret.length < 32 || /^(?:change[-_]?me|replace[-_]|your[-_])|^(.)\1+$/i.test(secret)) {
    issues.push("Invalid VAULT_SESSION_SECRET");
  }
  const hash = env.VAULT_PASSWORD_HASH?.replace(/\\\$/g, "$");
  if (!hash) issues.push("Missing VAULT_PASSWORD_HASH");
  else if (!/^\$2[aby]\$(0[4-9]|[12]\d|3[01])\$[./A-Za-z0-9]{53}$/.test(hash)) {
    issues.push("Invalid bcrypt VAULT_PASSWORD_HASH");
  }
  if (env.VERCEL_ENV === "production") {
    for (const key of ["VAULT_OWNER_NAME", "VAULT_OWNER_INITIALS"]) {
      if (!env[key]?.trim()) issues.push("Missing " + key);
    }
  }

  try {
    getServerEnv(env);
  } catch (error) {
    if (!(error instanceof ZodError)) throw error;
    for (const issue of error.issues) issues.push("Invalid " + issue.path[0].toString());
  }
  return issues;
}
