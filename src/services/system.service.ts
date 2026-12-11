import { prisma } from "@/lib/db";

export interface SystemHealthStatus {
  status: "ok" | "degraded";
  service: "vault-api";
  phase: "phase-0";
  database: "connected" | "unconfigured" | "unreachable";
  timestamp: string;
}

export async function getSystemHealthStatus(): Promise<SystemHealthStatus> {
  const timestamp = new Date().toISOString();

  if (!process.env.DATABASE_URL) {
    return {
      status: "degraded",
      service: "vault-api",
      phase: "phase-0",
      database: "unconfigured",
      timestamp,
    };
  }

  try {
    await prisma.$queryRaw`SELECT 1`;
    return {
      status: "ok",
      service: "vault-api",
      phase: "phase-0",
      database: "connected",
      timestamp,
    };
  } catch {
    return {
      status: "degraded",
      service: "vault-api",
      phase: "phase-0",
      database: "unreachable",
      timestamp,
    };
  }
}
