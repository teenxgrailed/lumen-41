/**
 * The database client of `scripts/trial-mail-dry-run.ts`. The bundle swaps it
 * in for `@/lib/prisma` (see `build:scripts`), so every query the shared code
 * makes runs inside one transaction that the database holds READ ONLY, or
 * fails. `log: []` keeps Prisma from printing query or error text, which can
 * carry ids.
 */
import { type Prisma, PrismaClient } from "@prisma/client";

type Client = Pick<PrismaClient, "$transaction" | "$disconnect">;

const TIMEOUT_MS = 5 * 60 * 1000;

export function createReadOnlyGate(connect: () => Client) {
  let current: Prisma.TransactionClient | null = null;

  const prisma = new Proxy({} as PrismaClient, {
    get(_target, key) {
      if (typeof key !== "string" || key === "then") return undefined;
      if (!current) {
        throw new Error("Database access outside the read-only transaction");
      }
      if (key.startsWith("$")) {
        throw new Error(`${key} is not available in a dry run`);
      }
      return current[key as keyof Prisma.TransactionClient];
    },
  });

  async function readOnly<T>(work: () => Promise<T>): Promise<T> {
    const client = connect();
    try {
      return await client.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
          const rows = await tx.$queryRawUnsafe<{ ro: string }[]>(
            "SELECT current_setting('transaction_read_only') AS ro"
          );
          if (rows[0]?.ro !== "on") {
            throw new Error("The transaction is not read only");
          }
          current = tx;
          try {
            return await work();
          } finally {
            current = null;
          }
        },
        { timeout: TIMEOUT_MS }
      );
    } finally {
      await client.$disconnect();
    }
  }

  return { prisma, readOnly };
}

export const { prisma, readOnly } = createReadOnlyGate(
  () => new PrismaClient({ log: [] })
);
