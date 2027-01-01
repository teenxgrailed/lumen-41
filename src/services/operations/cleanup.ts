import { reapSchedulingRuns } from "@/services/scheduling/runs";

import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { reapExpiredIdempotencyRecords } from "@/lib/pwa/offline-mutation";

const LOG_SOURCE = "DailyCleanup";

/** Rows per delete, so a long backlog never becomes one huge statement. */
export const LOG_DELETE_BATCH = 5_000;

/** Every log row past its `expiresAt` (set from the retention when written). */
export async function deleteExpiredLogs(): Promise<number> {
  const before = newDate();
  let total = 0;
  for (;;) {
    const rows = await prisma.log.findMany({
      where: { expiresAt: { lt: before } },
      select: { id: true },
      take: LOG_DELETE_BATCH,
    });
    if (!rows.length) return total;
    const { count } = await prisma.log.deleteMany({
      where: { id: { in: rows.map((row) => row.id) } },
    });
    total += count;
    // Nothing went (someone else is deleting them): stop rather than spin.
    if (!count || rows.length < LOG_DELETE_BATCH) return total;
  }
}

export interface CleanupSummary {
  logs: number;
  idempotencyRecords: number;
  schedulingRunsFailed: number;
  schedulingRunsDeleted: number;
  /** The kinds that did not run to the end. */
  failed: string[];
}

/**
 * The daily removal of expired rows, used by the worker and by
 * `/api/logs/cleanup`. One kind failing does not stop the others.
 */
export async function runDailyCleanup(): Promise<CleanupSummary> {
  const summary: CleanupSummary = {
    logs: 0,
    idempotencyRecords: 0,
    schedulingRunsFailed: 0,
    schedulingRunsDeleted: 0,
    failed: [],
  };
  const errors: Record<string, string> = {};
  const attempt = async (kind: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      summary.failed.push(kind);
      errors[kind] = error instanceof Error ? error.message : String(error);
    }
  };

  await attempt("logs", async () => {
    summary.logs = await deleteExpiredLogs();
  });
  await attempt("idempotencyRecords", async () => {
    summary.idempotencyRecords = (await reapExpiredIdempotencyRecords()).count;
  });
  await attempt("schedulingRuns", async () => {
    const runs = await reapSchedulingRuns();
    summary.schedulingRunsFailed = runs.failed;
    summary.schedulingRunsDeleted = runs.deleted;
  });

  const line = { ...summary, failed: summary.failed.join(",") };
  if (summary.failed.length) {
    await logger.error("Daily cleanup", { ...line, ...errors }, LOG_SOURCE);
  } else {
    await logger.info("Daily cleanup", line, LOG_SOURCE);
  }
  return summary;
}
