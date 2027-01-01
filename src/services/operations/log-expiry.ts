import { Prisma } from "@prisma/client";

import { newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

import { type LogParts, logKind } from "./log-kind";

/** Rows per delete, so a long backlog never becomes one huge statement. */
export const LOG_DELETE_BATCH = 5_000;

type Gone = LogParts & { timestamp: Date };

/**
 * Removes one batch of expired rows and adds them to `LogSummary`, in one
 * transaction: a row is counted exactly when it is gone. Rows another run is
 * deleting are skipped, so two runs never count one twice.
 */
async function removeBatch(before: Date): Promise<number> {
  return prisma.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<Gone[]>(Prisma.sql`
        DELETE FROM "Log" WHERE id IN (
          SELECT id FROM "Log" WHERE "expiresAt" < ${before}
          LIMIT ${LOG_DELETE_BATCH}
          FOR UPDATE SKIP LOCKED
        )
        RETURNING "timestamp", level, source, message, metadata
      `);

      const sums = new Map<
        string,
        Prisma.LogSummaryCreateInput & { count: number }
      >();
      for (const row of rows) {
        const day = newDate(
          `${row.timestamp.toISOString().slice(0, 10)}T00:00:00.000Z`
        );
        const parts = logKind(row);
        const key = JSON.stringify([day, parts]);
        const sum = sums.get(key) ?? { day, ...parts, count: 0 };
        sum.count += 1;
        sums.set(key, sum);
      }

      for (const { count, ...key } of sums.values()) {
        const day = key.day as Date;
        await tx.logSummary.upsert({
          where: {
            day_level_source_kind: {
              day,
              level: key.level,
              source: key.source,
              kind: key.kind,
            },
          },
          create: { ...key, count },
          update: { count: { increment: count } },
        });
      }
      return rows.length;
    },
    // A first batch can have many kinds to write.
    { timeout: 60_000 }
  );
}

/**
 * Every log row past its `expiresAt` (set from the retention when written),
 * removed and counted.
 */
export async function deleteExpiredLogs(): Promise<number> {
  const before = newDate();
  let total = 0;
  for (;;) {
    const removed = await removeBatch(before);
    total += removed;
    if (removed < LOG_DELETE_BATCH) return total;
  }
}
