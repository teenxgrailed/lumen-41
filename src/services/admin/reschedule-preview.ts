import { planScheduleForUser } from "@/services/scheduling/TaskSchedulingService";
import type { PlannedMove } from "@/services/scheduling/TaskSchedulingService";

import { formatInTimeZone, newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

import {
  STAGING_USER_NAME,
  internalEmailsFromEnv,
  isInternalAccount,
} from "./internal-accounts";

const LOG_SOURCE = "AdminReschedulePreview";
const HOUR_MS = 60 * 60 * 1_000;

export interface MoveSums {
  /** Tasks the scheduler may move. */
  considered: number;
  unchanged: number;
  moved: { withinHour: number; sameDay: number; otherDay: number };
  /** No time now, would get one. */
  gained: number;
  /** A time now, would have none. */
  lost: number;
  /** No time now and none after. */
  stillWithout: number;
}

export interface AdminReschedulePreview {
  people: {
    /** With auto-schedule settings, our own accounts left out. */
    total: number;
    withChanges: number;
    /** Could not be planned; their tasks are not in the sums. */
    failed: number;
  };
  tasks: MoveSums;
  notes: string[];
  generatedAt: string;
}

const emptySums = (): MoveSums => ({
  considered: 0,
  unchanged: 0,
  moved: { withinHour: 0, sameDay: 0, otherDay: 0 },
  gained: 0,
  lost: 0,
  stillWithout: 0,
});

/** Adds one task's move to the sums; true when it is a change. */
export function countMove(
  sums: MoveSums,
  { before, after }: PlannedMove,
  timeZone: string
): boolean {
  sums.considered += 1;
  if (!before || !after) {
    if (after) sums.gained += 1;
    else if (before) sums.lost += 1;
    else sums.stillWithout += 1;
    return Boolean(before || after);
  }
  const distance = Math.abs(after.getTime() - before.getTime());
  if (distance === 0) {
    sums.unchanged += 1;
    return false;
  }
  const day = (date: Date) => formatInTimeZone(date, timeZone, "yyyy-MM-dd");
  if (distance <= HOUR_MS) sums.moved.withinHour += 1;
  else if (day(before) === day(after)) sums.moved.sameDay += 1;
  else sums.moved.otherDay += 1;
  return true;
}

/**
 * What planning everybody again now would change, as sums. Each person is a
 * dry run of the scheduler: nothing of theirs is written.
 */
export async function getAdminReschedulePreview(
  exclude: readonly string[] = [],
  now: Date = newDate()
): Promise<AdminReschedulePreview> {
  const accounts = await prisma.user.findMany({
    where: { autoScheduleSettings: { isNot: null } },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      sandboxKind: true,
      internal: true,
    },
    orderBy: { id: "asc" },
  });
  const ownerEmails = internalEmailsFromEnv();
  const ids = accounts
    .filter(
      (user) =>
        !exclude.includes(user.id) &&
        !isInternalAccount(user, ownerEmails) &&
        !(user.email === null && user.name === STAGING_USER_NAME)
    )
    .map((user) => user.id);

  const tasks = emptySums();
  let withChanges = 0;
  let failed = 0;
  // One at a time: a run per person is many reads.
  for (const id of ids) {
    try {
      const plan = await planScheduleForUser(id);
      let changed = false;
      for (const move of plan.moves) {
        changed = countMove(tasks, move, plan.timeZone) || changed;
      }
      if (changed) withChanges += 1;
    } catch (error) {
      failed += 1;
      logger.warn(
        "Could not preview a person's schedule",
        { error: error instanceof Error ? error.message : String(error) },
        LOG_SOURCE
      );
    }
  }

  return {
    people: { total: ids.length, withChanges, failed },
    tasks,
    notes: [
      "A dry run of the scheduler from now; the real run, later, starts from a later time.",
      "moved: withinHour is an hour or less either way; sameDay and otherDay are further, by the person's own day.",
      "Only a task's first start is compared.",
    ],
    generatedAt: now.toISOString(),
  };
}
