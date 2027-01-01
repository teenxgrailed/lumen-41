import {
  type SchedulePlan,
  planScheduleForUser,
} from "@/services/scheduling/TaskSchedulingService";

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
/** A call stops taking people after this and says where to go on. */
export const PREVIEW_BUDGET_MS = 40_000;

/** What a run would do to one task: its first start now and then. */
export interface PlannedMove {
  before: Date | null;
  after: Date | null;
}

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
    /** Planned in this call. */
    planned: number;
    withChanges: number;
    /** Could not be planned; their tasks are not in the sums. */
    failed: number;
  };
  /** Sums of the people planned in this call only. */
  tasks: MoveSums;
  /** Pass back as `cursor` for the rest; null when everyone is done. */
  nextCursor: string | null;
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

/** The plan's moves, against the times the tasks have now. */
async function movesOf(plan: SchedulePlan): Promise<PlannedMove[]> {
  const ids = [...plan.movableIds, ...plan.cutIds];
  const rows = await prisma.task.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      scheduledStart: true,
      scheduledBlocks: {
        orderBy: { start: "asc" },
        take: 1,
        select: { start: true },
      },
    },
  });
  const after = new Map<string, Date>();
  for (const block of plan.result.blocks) {
    const first = after.get(block.taskId);
    if (!first || block.start < first) after.set(block.taskId, block.start);
  }
  return rows.map((row) => ({
    before: row.scheduledStart ?? row.scheduledBlocks[0]?.start ?? null,
    after: after.get(row.id) ?? null,
  }));
}

/**
 * What planning everybody again now would change, as sums. Each person is the
 * scheduler's own plan, which writes nothing. People go one at a time, and a
 * call that has run for `PREVIEW_BUDGET_MS` stops and returns a cursor.
 */
export async function getAdminReschedulePreview(
  options: { exclude?: readonly string[]; cursor?: string } = {},
  clock: () => Date = newDate
): Promise<AdminReschedulePreview> {
  const started = clock();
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
        !options.exclude?.includes(user.id) &&
        !isInternalAccount(user, ownerEmails) &&
        !(user.email === null && user.name === STAGING_USER_NAME)
    )
    .map((user) => user.id);
  const remaining = ids.filter((id) => !options.cursor || id > options.cursor);

  const tasks = emptySums();
  let planned = 0;
  let withChanges = 0;
  let failed = 0;
  let nextCursor: string | null = null;
  for (const [index, id] of remaining.entries()) {
    // At least one person a call, so a cursor always moves on.
    if (
      index > 0 &&
      clock().getTime() - started.getTime() >= PREVIEW_BUDGET_MS
    ) {
      nextCursor = remaining[index - 1];
      break;
    }
    try {
      const plan = await planScheduleForUser(id);
      let changed = false;
      for (const move of await movesOf(plan)) {
        changed = countMove(tasks, move, plan.timeZone) || changed;
      }
      planned += 1;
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
    people: { total: ids.length, planned, withChanges, failed },
    tasks,
    nextCursor,
    notes: [
      "The scheduler's plan from now, nothing written; the real run, later, starts from a later time.",
      "moved: withinHour is an hour or less either way; sameDay and otherDay are further, by the person's own day.",
      "Only a task's first start is compared.",
    ],
    generatedAt: started.toISOString(),
  };
}
