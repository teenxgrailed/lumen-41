import {
  type SchedulePlan,
  planScheduleForUser,
} from "@/services/scheduling/TaskSchedulingService";
import { effectiveDeadline } from "@/services/scheduling/engine";

import { addDays, formatInTimeZone, newDate } from "@/lib/date-utils";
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
/** Seen in the app this recently: "active". */
const ACTIVE_DAYS = 14;

/** What a run would do to one task: its first start now and then. */
export interface PlannedMove {
  before: Date | null;
  after: Date | null;
}

export interface TaskMove extends PlannedMove {
  id: string;
  deadline: Date | null;
  /** The end of the last block now and then. */
  beforeEnd: Date | null;
  afterEnd: Date | null;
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

/** One kind of account, by whether the start a task has now has passed. */
export interface GroupSums {
  people: number;
  withChanges: number;
  /** Had a start before now. */
  past: MoveSums;
  /** Has a start now or later. */
  ahead: MoveSums;
  /** Had no time. */
  noTime: MoveSums;
}

export interface AheadSums {
  /** New first start before the present one. */
  earlier: number;
  later: number;
  /** Of `later`: would end after the Deadline and does not now. */
  laterPastDeadline: number;
}

export interface Rerun {
  /** Tasks with a time in the first plan. */
  checked: number;
  /** Of those, another first start (or none) in the second. */
  movedAgain: number;
}

export interface RerunSums {
  /** The first plan taken as written, planned again at the same moment. */
  sameNow: Rerun;
  /** The same, one hour later. */
  hourLater: Rerun;
  /** Of `hourLater`: tasks whose first-plan start had not come yet. */
  hourLaterStillAhead: Rerun;
}

export interface StabilitySums {
  /** Active people planned again. */
  people: number;
  failed: number;
  /** The second run is the person's press: everything is laid out again. */
  button: RerunSums;
  /** The second run is one nobody asked for: places that hold stay. */
  auto: RerunSums;
  /** Why `auto.hourLaterStillAhead` moved: why the place was not kept. */
  autoMovedBecause: Record<string, number>;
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
  /** `tasks` again, split; the three of both groups add up to it. */
  byActivity: { active: GroupSums; other: GroupSums };
  ahead: AheadSums;
  /** Why the `lost` tasks get no time: the plan limit or the engine's reason. */
  lostBecause: Record<string, number>;
  stability: StabilitySums;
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

const emptyRerunSums = (): RerunSums => ({
  sameNow: { checked: 0, movedAgain: 0 },
  hourLater: { checked: 0, movedAgain: 0 },
  hourLaterStillAhead: { checked: 0, movedAgain: 0 },
});

const emptyGroup = (): GroupSums => ({
  people: 0,
  withChanges: 0,
  past: emptySums(),
  ahead: emptySums(),
  noTime: emptySums(),
});

/** First start and last end of every task the plan placed. */
function spans(plan: SchedulePlan) {
  const found = new Map<string, { start: Date; end: Date }>();
  for (const { taskId, start, end } of plan.result.blocks) {
    const span = found.get(taskId);
    found.set(taskId, {
      start: span && span.start < start ? span.start : start,
      end: span && span.end > end ? span.end : end,
    });
  }
  return found;
}

export function countAhead(
  sums: AheadSums,
  move: Omit<TaskMove, "id">,
  now: Date,
  timeZone: string
): void {
  const { before, after, beforeEnd, afterEnd, deadline } = move;
  if (!before || !after || before < now) return;
  if (after < before) sums.earlier += 1;
  if (after <= before) return;
  sums.later += 1;
  if (!deadline || !afterEnd) return;
  const due = effectiveDeadline(deadline, timeZone);
  if (afterEnd > due && !(beforeEnd && beforeEnd > due)) {
    sums.laterPastDeadline += 1;
  }
}

/** Counts what the second plan does to the times of the first. */
export function countRerun(
  sums: Rerun,
  first: SchedulePlan,
  second: SchedulePlan,
  from: Date | null = null,
  because?: Record<string, number>
): void {
  const again = spans(second);
  const kept = new Set(second.keptIds);
  for (const [id, span] of spans(first)) {
    if (from && span.start < from) continue;
    sums.checked += 1;
    if (
      !kept.has(id) &&
      again.get(id)?.start.getTime() !== span.start.getTime()
    ) {
      sums.movedAgain += 1;
      if (because) {
        const why =
          second.result.rejected?.[id] ??
          (second.cutIds.includes(id) ? "plan_limit" : "not_planned");
        because[why] = (because[why] ?? 0) + 1;
      }
    }
  }
}

/** The plan's moves, against the times the tasks have now. */
async function movesOf(plan: SchedulePlan): Promise<TaskMove[]> {
  const ids = [...plan.movableIds, ...plan.cutIds];
  const rows = await prisma.task.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      scheduledStart: true,
      scheduledEnd: true,
      deadline: true,
      scheduledBlocks: {
        orderBy: { start: "asc" },
        select: { start: true, end: true },
      },
    },
  });
  const after = spans(plan);
  return rows.map((row) => ({
    id: row.id,
    deadline: row.deadline,
    before: row.scheduledStart ?? row.scheduledBlocks[0]?.start ?? null,
    beforeEnd: row.scheduledBlocks.at(-1)?.end ?? row.scheduledEnd,
    after: after.get(row.id)?.start ?? null,
    afterEnd: after.get(row.id)?.end ?? null,
  }));
}

/** Plans four times more, each time as if the first plan had been written. */
async function replan(
  userId: string,
  first: SchedulePlan,
  stability: StabilitySums
): Promise<void> {
  const assume = {
    movableIds: first.movableIds,
    cutIds: first.cutIds,
    blocks: first.result.blocks,
    at: first.now,
  };
  const later = new Date(first.now.getTime() + HOUR_MS);
  try {
    const sums = { button: emptyRerunSums(), auto: emptyRerunSums() };
    const because: Record<string, number> = {};
    for (const mode of ["button", "auto"] as const) {
      const keepPlaced = mode === "auto";
      const same = await planScheduleForUser(userId, {
        now: first.now,
        assume,
        keepPlaced,
      });
      const after = await planScheduleForUser(userId, {
        now: later,
        assume,
        keepPlaced,
      });
      countRerun(sums[mode].sameNow, first, same);
      countRerun(sums[mode].hourLater, first, after);
      countRerun(
        sums[mode].hourLaterStillAhead,
        first,
        after,
        later,
        keepPlaced ? because : undefined
      );
    }
    // Added only when every plan was made, so the modes compare.
    for (const mode of ["button", "auto"] as const) {
      for (const key of [
        "sameNow",
        "hourLater",
        "hourLaterStillAhead",
      ] as const) {
        stability[mode][key].checked += sums[mode][key].checked;
        stability[mode][key].movedAgain += sums[mode][key].movedAgain;
      }
    }
    for (const [why, count] of Object.entries(because)) {
      stability.autoMovedBecause[why] =
        (stability.autoMovedBecause[why] ?? 0) + count;
    }
    stability.people += 1;
  } catch (error) {
    // The first plan is already in the sums; only the second is missing.
    stability.failed += 1;
    logger.warn(
      "Could not plan a person's schedule again",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
  }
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
      lastActiveAt: true,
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
  const activeSince = addDays(started, -ACTIVE_DAYS);
  const activeIds = new Set(
    accounts
      .filter((user) => user.lastActiveAt && user.lastActiveAt >= activeSince)
      .map((user) => user.id)
  );
  const remaining = ids.filter((id) => !options.cursor || id > options.cursor);

  const tasks = emptySums();
  const byActivity = { active: emptyGroup(), other: emptyGroup() };
  const ahead: AheadSums = { earlier: 0, later: 0, laterPastDeadline: 0 };
  const lostBecause: Record<string, number> = {};
  const stability: StabilitySums = {
    people: 0,
    failed: 0,
    button: emptyRerunSums(),
    auto: emptyRerunSums(),
    autoMovedBecause: {},
  };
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
      const moves = await movesOf(plan);
      const group = byActivity[activeIds.has(id) ? "active" : "other"];
      const cut = new Set(plan.cutIds);
      const reasons = new Map(
        plan.result.unscheduled.map((task) => [task.taskId, task.reason])
      );
      let changed = false;
      for (const move of moves) {
        changed = countMove(tasks, move, plan.timeZone) || changed;
        const split = !move.before
          ? group.noTime
          : move.before < plan.now
            ? group.past
            : group.ahead;
        countMove(split, move, plan.timeZone);
        countAhead(ahead, move, plan.now, plan.timeZone);
        if (move.before && !move.after) {
          const why = cut.has(move.id)
            ? "PLAN_LIMIT"
            : (reasons.get(move.id) ?? "OTHER");
          lostBecause[why] = (lostBecause[why] ?? 0) + 1;
        }
      }
      planned += 1;
      group.people += 1;
      if (changed) {
        withChanges += 1;
        group.withChanges += 1;
      }
      if (activeIds.has(id)) await replan(id, plan, stability);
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
    byActivity,
    ahead,
    lostBecause,
    stability,
    nextCursor,
    notes: [
      "The scheduler's plan from now, nothing written; the real run, later, starts from a later time.",
      "moved: withinHour is an hour or less either way; sameDay and otherDay are further, by the person's own day.",
      "Only a task's first start is compared.",
      `active: used Needt in the last ${ACTIVE_DAYS} days. past and ahead: the start the task has now, against the moment of the plan.`,
      "stability (active people only): the first plan is taken as written, nothing is, and planned again: button lays everything out, auto keeps the places that hold.",
    ],
    generatedAt: started.toISOString(),
  };
}
