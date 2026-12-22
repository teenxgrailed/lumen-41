import type { Prisma } from "@prisma/client";

import { habitDayKey } from "@/lib/habit-completion-date";
import type { prisma } from "@/lib/prisma";

import { dateFromKey, keyFromDate } from "./rules";

/**
 * Only the evening review closes a day plan, so a skipped review leaves a past
 * plan `draft` or `active` forever. A plan counts as open only while its date
 * is today or later in the person's time zone; one dated before today is
 * finished, whatever its stored status says (`settings.ts` reads it the same
 * way). Nothing here closes a plan; this is the one rule everything that asks
 * "is this task in an open plan?" must go through.
 */
export const OPEN_PLAN_STATUSES = ["draft", "active"] as const;

/** `YYYY-MM-DD` of today on the person's wall clock. */
export function todayKeyIn(now: Date, timeZone: string): string {
  return habitDayKey(now, timeZone);
}

/** True when a plan dated `planDate` (`@db.Date`) is not before today. */
export function isPlanDateOpen(
  planDate: Date,
  now: Date,
  timeZone: string
): boolean {
  return keyFromDate(planDate) >= todayKeyIn(now, timeZone);
}

/**
 * The `DayPlan` filter for "an open plan": one of `statuses` (draft and active
 * unless narrowed) and dated today or later for this person.
 */
export function openPlanWhere(
  now: Date,
  timeZone: string,
  statuses: readonly ("draft" | "active")[] = OPEN_PLAN_STATUSES
): Prisma.DayPlanWhereInput {
  const today = dateFromKey(todayKeyIn(now, timeZone));
  return {
    status: { in: [...statuses] },
    ...(today ? { date: { gte: today } } : {}),
  };
}

/**
 * The latest date of each task's draft or active plan, for a batch of tasks
 * read for many people at once. Whether that plan is still open depends on the
 * person's time zone, so the caller judges each task with `isInOpenPlan`.
 */
export async function latestPlanDates(
  db: Pick<typeof prisma, "dayPlanItem">,
  taskIds: string[]
): Promise<Map<string, Date>> {
  const latest = new Map<string, Date>();
  if (taskIds.length === 0) return latest;
  const items = await db.dayPlanItem.findMany({
    where: {
      taskId: { in: taskIds },
      plan: { status: { in: [...OPEN_PLAN_STATUSES] } },
    },
    select: { taskId: true, plan: { select: { date: true } } },
  });
  for (const item of items) {
    const known = latest.get(item.taskId);
    if (!known || item.plan.date > known)
      latest.set(item.taskId, item.plan.date);
  }
  return latest;
}

/** True when the task's latest plan (from `latestPlanDates`) is still open. */
export function isInOpenPlan(
  latest: ReadonlyMap<string, Date>,
  taskId: string,
  now: Date,
  timeZone: string
): boolean {
  const date = latest.get(taskId);
  return date !== undefined && isPlanDateOpen(date, now, timeZone);
}
