import { parseEnv } from "@neon/env";
import { PrismaClient } from "@prisma/client";
import neonConfig from "../../neon";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function resolveNeonPooledDatabaseUrl(): string | undefined {
  if (!process.env.DATABASE_URL) {
    return undefined;
  }
  const { postgres } = parseEnv(neonConfig, ["DATABASE_URL"]);
  return postgres.databaseUrl;
}

function createPrismaClient(): PrismaClient {
  const databaseUrl = resolveNeonPooledDatabaseUrl();
  return new PrismaClient({
    ...(databaseUrl ? { datasources: { db: { url: databaseUrl } } } : {}),
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : [],
  });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

// Reuse the pool across route bundles in the same warm server process.
globalForPrisma.prisma = prisma;
