import { prisma } from "@/lib/db";

export interface SystemHealthStatus {
  status: "ok" | "degraded";
  timestamp: string;
}

export async function getSystemHealthStatus(): Promise<SystemHealthStatus> {
  const timestamp = new Date().toISOString();

  if (!process.env.DATABASE_URL) {
    return { status: "degraded", timestamp };
  }

  try {
    await prisma.$queryRaw`SELECT 1`;
    return { status: "ok", timestamp };
  } catch {
    return { status: "degraded", timestamp };
  }
}
