import { replanAfterEdit } from "@/services/scheduling/auto-reschedule";

import { logger } from "@/lib/logger";

const LOG_SOURCE = "TaskReplan";

/** What the scheduler reads from a task, or frees with it. */
const PLANNING_FIELDS = [
  "status",
  "isArchived",
  "trashedAt",
  "assigneeId",
  "estimatedMinutes",
  "dueDate",
  "availableFrom",
  "deadline",
  "hardDeadline",
  "priorityLevel",
  "energyRequired",
  "minChunkMinutes",
  "splitAllowed",
  "scheduleId",
  "isAutoScheduled",
  "scheduleLocked",
  "scheduledStart",
  "scheduledEnd",
  "dependsOnId",
] as const;

type Row = Partial<Record<(typeof PLANNING_FIELDS)[number], unknown>>;

const same = (a: unknown, b: unknown) =>
  (a instanceof Date ? a.getTime() : (a ?? null)) ===
  (b instanceof Date ? b.getTime() : (b ?? null));

/**
 * Whether a change to one task leaves the person's plan out of date: it holds
 * or held an hour, or is Needt's to place, and something the scheduler reads
 * about it is different now. A new name is not; nor is ticking off a task that
 * never had a time.
 */
export function changesPlan(before: Row, after: Row): boolean {
  const inPlan = (row: Row) =>
    Boolean(row.isAutoScheduled || row.scheduledStart);
  return (
    (inPlan(before) || inPlan(after)) &&
    PLANNING_FIELDS.some((key) => !same(before[key], after[key]))
  );
}

/**
 * Asks for the replan after an edit (with Undo, as the hourly one); the write
 * that asked for it never waits.
 */
export function replanAfter(userId: string, taskId: string) {
  const ask = async () => {
    await replanAfterEdit(userId, [taskId]);
  };
  // Async, so that even a failure to start the call cannot fail the write.
  void ask().catch((error: unknown) =>
    logger.warn(
      "Could not start planning after a change",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    )
  );
}
