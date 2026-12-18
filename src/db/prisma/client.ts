import { PrismaPg } from "@prisma/adapter-pg";
import type { AppEnv } from "@/config/env";
import { PrismaClient } from "@/generated/prisma/client/client";

/**
 * One pooled client per process. Safe behind Supabase's transaction pooler (port 6543):
 * the pg adapter sends unnamed statements, and interactive transactions pin a connection.
 * Keep DATABASE_POOL_MAX small on serverless, where every instance owns a pool.
 */
export function createPrismaClient(env: Pick<AppEnv, "DATABASE_URL" | "DATABASE_POOL_MAX">): PrismaClient {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required for the postgres driver");
  const adapter = new PrismaPg({
    connectionString: env.DATABASE_URL,
    max: env.DATABASE_POOL_MAX,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
  });
  return new PrismaClient({ adapter, transactionOptions: { maxWait: 5_000, timeout: 20_000 } });
}

export type { PrismaClient };
