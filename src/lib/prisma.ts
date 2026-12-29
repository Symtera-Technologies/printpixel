import "server-only";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "@/generated/prisma/client";

// Prisma 7 requires a driver adapter. The adapter takes discrete connection
// fields; the Prisma CLI reads DATABASE_URL from prisma.config.ts instead.
const adapter = new PrismaMariaDb({
  host: process.env.DATABASE_HOST,
  port: Number(process.env.DATABASE_PORT ?? 3306),
  user: process.env.DATABASE_USER,
  password: process.env.DATABASE_PASSWORD,
  database: process.env.DATABASE_NAME,
  connectionLimit: 5,
  // MySQL 8 defaults to the caching_sha2_password plugin, which needs the
  // server's RSA public key to send credentials over a non-TLS connection.
  // Fine for localhost development; on an untrusted network use TLS and a
  // pinned key (cachingRsaPublicKey) instead of retrieving it on the fly.
  allowPublicKeyRetrieval: true,
});

// Reuse one client across dev HMR reloads so we don't exhaust connections.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma ?? new PrismaClient({ adapter });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
