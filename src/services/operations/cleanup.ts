import { reapSchedulingRuns } from "@/services/scheduling/runs";

import { logger } from "@/lib/logger";
import { reapExpiredIdempotencyRecords } from "@/lib/pwa/offline-mutation";

import { deleteExpiredLogs } from "./log-expiry";

const LOG_SOURCE = "DailyCleanup";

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
