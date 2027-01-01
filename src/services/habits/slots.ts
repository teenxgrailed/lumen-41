import { withUserLock } from "@/services/scheduling/user-schedule-lock";
import { type Habit, HabitKind, type Prisma } from "@prisma/client";

import { addMinutes, newDate } from "@/lib/date-utils";
import { habitSlotsEnabled } from "@/lib/feature-flags";
import { HABIT_SLOTS } from "@/lib/feature-flags-keys";
import {
  habitDateFromKey,
  habitDayKey,
  normalizeUserTimeZone,
} from "@/lib/habit-completion-date";
import { logger } from "@/lib/logger";
import { HABIT_TASK_SOURCE } from "@/lib/plan-limits";
import { prisma } from "@/lib/prisma";
import { enqueueReschedule } from "@/lib/queue/enqueue";
import { publishRealtimeEventSafe } from "@/lib/realtime/publish";
import { deleteTaskBlockEvent } from "@/lib/task-block-push";

import { TaskStatus } from "@/types/task";

import {
  occurrenceAtOf,
  occurrenceDayKey,
  slotDayKeys,
  slotPlacement,
  slotStart,
} from "./slot-days";

/**
 * "A habit owns a slot: a standing block the scheduler may not move. Habits are
 * the skeleton the day is planned around." (docs/handoff/PORT.md)
 *
 * The block is a `Task` with `habitId` and `habitOccurrenceAt`, one per day,
 * seven days ahead. Everything here is behind `habit_slots`: while it is off
 * for a person, nothing is read beyond the flag and nothing is written.
 */

const LOG_SOURCE = "HabitSlots";
const HOUR_MS = 3_600_000;
/** People nobody has seen for this long get no new days. */
const ACTIVE_DAYS = 14;
const PEOPLE_PER_PAGE = 50;
const MISSED_PER_RUN = 1000;

interface Person {
  userId: string;
  timeZone: string;
  weekStartsOn: 0 | 1;
  /** "Just the day": Needt gives no hours, so only a habit's own time counts. */
  justTheDay: boolean;
}

async function loadPerson(userId: string): Promise<Person> {
  const settings = await prisma.userSettings.findUnique({
    where: { userId },
    select: { timeZone: true, weekStartDay: true, prefs: true },
  });
  const prefs = settings?.prefs as { newTasks?: unknown } | null | undefined;
  return {
    userId,
    timeZone: normalizeUserTimeZone(settings?.timeZone),
    weekStartsOn: settings?.weekStartDay === "sunday" ? 0 : 1,
    //todo: read it with `newTasksMode` (lib/needt3/new-tasks) once #1047 is in.
    justTheDay: prefs?.newTasks === "day",
  };
}

/** The habit is being done: one to quit, a paused one and an example hold nothing. */
const LIVE_HABIT = {
  kind: HabitKind.BUILD,
  isActive: true,
  archivedAt: null,
  isSample: false,
} satisfies Prisma.HabitWhereInput;

const isLive = (habit: Habit) =>
  habit.kind === HabitKind.BUILD &&
  habit.isActive &&
  !habit.archivedAt &&
  !habit.isSample;

const contentOf = (habit: Habit) => ({
  title: habit.title,
  description: habit.description,
  duration: habit.estimatedMinutes,
  estimatedMinutes: habit.estimatedMinutes,
  energyRequired: habit.energyRequired,
  priorityLevel: habit.priority,
  projectId: habit.projectId,
  scheduleId: habit.scheduleId,
});

const ROW = {
  id: true,
  title: true,
  description: true,
  status: true,
  isArchived: true,
  trashedAt: true,
  somedayAt: true,
  habitOccurrenceAt: true,
  availableFrom: true,
  scheduledStart: true,
  scheduleLocked: true,
  blockEventId: true,
  blockFeedId: true,
  _count: { select: { timeEntries: true, focusSessions: true } },
} satisfies Prisma.TaskSelect;
type Row = Prisma.TaskGetPayload<{ select: typeof ROW }>;

/** Open and untouched: no work in it, and not put away by the person. */
const isOpen = (row: Row) =>
  row.status === TaskStatus.TODO &&
  !row.isArchived &&
  !row.trashedAt &&
  !row.somedayAt &&
  row._count.timeEntries === 0 &&
  row._count.focusSessions === 0;

/**
 * Put away with its habit (`putAway`), to come back with it. Every day of a
 * habit is made with an earliest moment (`availableFrom`) and only `putAway`
 * takes it off, so what the person archived is told apart and left to them.
 */
const isPutAway = (row: Row) =>
  row.isArchived &&
  row.availableFrom === null &&
  row.status === TaskStatus.TODO &&
  !row.trashedAt &&
  !row.somedayAt;

/** An archived day holds no hour, so nothing is planned around it. */
const AWAY = {
  isArchived: true,
  scheduledStart: null,
  scheduledEnd: null,
  scheduleLocked: false,
} satisfies Prisma.TaskUpdateManyMutationInput;

/**
 * Takes days off the plan: archived and never deleted, because a person may
 * have written a note in one, or added steps, a comment, a file or a link.
 */
async function putAway(userId: string, rows: Row[], now: Date) {
  const ids = rows.map((row) => row.id);
  await prisma.task.updateMany({
    // Still open: one ticked since it was read is a done day, and stays.
    where: { id: { in: ids }, status: TaskStatus.TODO },
    data: {
      ...AWAY,
      archivedAt: now,
      // The mark `isPutAway` reads.
      availableFrom: null,
      deadline: null,
      hardDeadline: false,
      blockEventId: null,
      blockFeedId: null,
      blockDirty: false,
    },
  });
  await prisma.scheduledBlock.deleteMany({
    where: { taskId: { in: ids }, task: { isArchived: true } },
  });
  for (const row of rows) {
    if (row.blockEventId && row.blockFeedId)
      void deleteTaskBlockEvent(userId, row.blockEventId, row.blockFeedId);
  }
}

/**
 * Adds the days the habit misses, and brings back the ones put away with it.
 * Returns what it read, for `alignHabit`.
 */
async function addDays(person: Person, habit: Habit, now: Date) {
  const { userId, timeZone } = person;
  const todayKey = habitDayKey(now, timeZone);
  const wanted =
    isLive(habit) && (habit.at || !person.justTheDay)
      ? slotDayKeys(habit, todayKey, person.weekStartsOn)
      : [];
  const [rows, completions] = await Promise.all([
    prisma.task.findMany({
      where: {
        habitId: habit.id,
        habitOccurrenceAt: { gte: newDate(now.getTime() - 48 * HOUR_MS) },
      },
      select: ROW,
    }),
    prisma.habitCompletion.findMany({
      where: { habitId: habit.id, date: { gte: habitDateFromKey(todayKey) } },
      select: { date: true },
    }),
  ]);
  const dayOf = (row: Row) =>
    occurrenceDayKey(row.habitOccurrenceAt as Date, timeZone);
  const started = (day: string) => {
    const start = slotStart(habit.at, day, timeZone);
    return start !== null && start <= now;
  };

  const taken = new Set([
    ...rows.map(dayOf),
    ...completions.map((c) => c.date.toISOString().slice(0, 10)),
  ]);
  const missing = wanted.filter((day) => !taken.has(day) && !started(day));
  const { count: added } = missing.length
    ? await prisma.task.createMany({
        data: missing.map((day) => ({
          ...contentOf(habit),
          ...slotPlacement(habit, day, timeZone),
          status: TaskStatus.TODO,
          source: HABIT_TASK_SOURCE,
          userId,
          assigneeId: userId,
          workspaceId: habit.workspaceId,
          habitId: habit.id,
          habitOccurrenceAt: occurrenceAtOf(day, timeZone),
        })),
        // (habitId, habitOccurrenceAt) is unique: a second writer adds nothing.
        skipDuplicates: true,
      })
    : { count: 0 };
  const back = rows.filter(
    (row) =>
      isPutAway(row) && wanted.includes(dayOf(row)) && !started(dayOf(row))
  );
  for (const row of back) {
    await prisma.task.updateMany({
      where: { id: row.id, isArchived: true },
      data: {
        // Its name and its note may be the person's own: those stay.
        ...contentOf(habit),
        title: row.title,
        description: row.description,
        ...slotPlacement(habit, dayOf(row), timeZone),
        isArchived: false,
        archivedAt: null,
      },
    });
  }
  return {
    todayKey,
    wanted,
    rows,
    dayOf,
    started,
    added: added + back.length > 0,
  };
}

/**
 * Brings every day the habit holds in line with it. `before` is the habit as it
 * was: only what changed is written, so an hour or a name a person gave one day
 * by hand stays when something else about the habit changes.
 */
async function alignHabit(
  person: Person,
  habit: Habit,
  before: Habit | undefined,
  now: Date
): Promise<boolean> {
  const { userId, timeZone } = person;
  const { todayKey, wanted, rows, dayOf, started, added } = await addDays(
    person,
    habit,
    now
  );
  const newTime = before !== undefined && before.at !== habit.at;
  const ahead = rows.filter((row) => dayOf(row) >= todayKey && isOpen(row));
  const gone = ahead.filter((row) => {
    if (!wanted.includes(dayOf(row))) return true;
    // Today's new time is over already: a place still to come has to go, one
    // whose time has passed stays to be ticked.
    return (
      newTime &&
      started(dayOf(row)) &&
      row.scheduledStart !== null &&
      row.scheduledStart > now
    );
  });
  if (gone.length) await putAway(userId, gone, now);

  const was = before && contentOf(before);
  const content = Object.fromEntries(
    Object.entries(contentOf(habit)).filter(
      ([key, value]) => was && was[key as keyof typeof was] !== value
    )
  ) as Partial<ReturnType<typeof contentOf>>;
  /** A day the person named or described in their own words keeps them. */
  const contentFor = (row: Row) => {
    const { title, description, ...rest } = content;
    return {
      ...rest,
      ...(title !== undefined && row.title === was?.title && { title }),
      ...(description !== undefined &&
        row.description === was?.description && { description }),
    };
  };
  const changed = Object.keys(content).length > 0;
  const kept =
    newTime || changed ? ahead.filter((row) => !gone.includes(row)) : [];
  // Days put away, or just brought back, hear of a new name too.
  if (changed) {
    for (const row of [
      ...gone,
      ...rows.filter((row) => dayOf(row) >= todayKey && isPutAway(row)),
    ])
      await prisma.task.updateMany({
        where: { id: row.id, status: TaskStatus.TODO },
        data: contentFor(row),
      });
  }
  for (const row of kept) {
    const day = dayOf(row);
    const replace = newTime && !started(day);
    const resizeFrom =
      !replace && content.estimatedMinutes && row.scheduleLocked
        ? row.scheduledStart
        : null;
    if (replace || resizeFrom)
      await prisma.scheduledBlock.deleteMany({ where: { taskId: row.id } });
    await prisma.task.updateMany({
      where: { id: row.id, status: TaskStatus.TODO },
      data: {
        ...contentFor(row),
        // Both belong to the project the row leaves.
        ...(content.projectId !== undefined && {
          stageId: null,
          roadmapStageId: null,
        }),
        ...(replace && slotPlacement(habit, day, timeZone)),
        ...(resizeFrom && {
          scheduledEnd: addMinutes(resizeFrom, habit.estimatedMinutes),
        }),
        ...(row.blockEventId && { blockDirty: true }),
      },
    });
  }
  return added || gone.length + kept.length > 0;
}

/** The rest of the day moves out of the way; the worker tells the open screens. */
function planAgain(userId: string) {
  void enqueueReschedule(userId).catch((error: unknown) =>
    logger.warn(
      "Could not start planning after a habit changed",
      { userId, error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    )
  );
}

/**
 * After a habit was created, edited, paused, archived or restored: its coming
 * days match it. Done days, days in the past and days with work in them are
 * never touched. `before` is the habit before an edit. Never throws: the habit
 * itself is saved by now.
 */
export async function syncHabitSlots(
  userId: string,
  habitId: string,
  before?: Habit,
  now: Date = newDate()
): Promise<void> {
  try {
    if (!(await habitSlotsEnabled(userId))) return;
    const changed = await withUserLock(
      "needt-habit-slots",
      userId,
      async () => {
        // Read under the lock: the top-up must not add days to a habit that is
        // being archived.
        const habit = await prisma.habit.findFirst({
          where: { id: habitId, userId },
        });
        return habit
          ? alignHabit(await loadPerson(userId), habit, before, now)
          : false;
      }
    );
    if (changed) planAgain(userId);
  } catch (error) {
    logger.error(
      "Could not bring a habit's days in line",
      {
        userId,
        habitId,
        error: error instanceof Error ? error.message : String(error),
      },
      LOG_SOURCE
    );
  }
}

/** The days a habit holds from today on, for the schedule route's answer. */
export async function comingSlots(habitId: string, now: Date = newDate()) {
  const rows = await prisma.task.findMany({
    where: {
      habitId,
      habitOccurrenceAt: { gt: newDate(now.getTime() - 24 * HOUR_MS) },
      isArchived: false,
      trashedAt: null,
    },
    select: { habitOccurrenceAt: true },
    orderBy: { habitOccurrenceAt: "asc" },
  });
  return rows.map((row) => row.habitOccurrenceAt as Date);
}

/* ---------- a tick on either side ---------- */

/** The habit was ticked or unticked for a day: so is its place on that day. */
export async function occurrenceFollowsHabit(
  userId: string,
  habitId: string,
  dateKey: string,
  completed: boolean
): Promise<void> {
  try {
    if (!(await habitSlotsEnabled(userId))) return;
    const midnight = habitDateFromKey(dateKey).getTime();
    const [{ timeZone }, rows] = await Promise.all([
      loadPerson(userId),
      prisma.task.findMany({
        where: {
          habitId,
          userId,
          isArchived: false,
          trashedAt: null,
          habitOccurrenceAt: {
            gte: newDate(midnight - 36 * HOUR_MS),
            lte: newDate(midnight + 36 * HOUR_MS),
          },
          status: completed
            ? { not: TaskStatus.COMPLETED }
            : TaskStatus.COMPLETED,
        },
        select: { id: true, habitOccurrenceAt: true, blockEventId: true },
      }),
    ]);
    const row = rows.find(
      (r) => occurrenceDayKey(r.habitOccurrenceAt as Date, timeZone) === dateKey
    );
    if (!row) return;
    await prisma.task.update({
      where: { id: row.id },
      data: {
        status: completed ? TaskStatus.COMPLETED : TaskStatus.TODO,
        completedAt: completed ? newDate() : null,
        ...(row.blockEventId && { blockDirty: true }),
      },
    });
    await publishRealtimeEventSafe(userId, "tasks-updated");
  } catch (error) {
    logFollow(userId, habitId, error);
  }
}

/** A habit's place was ticked or unticked: so is the habit for that day. */
export async function habitFollowsOccurrence(
  userId: string,
  task: {
    habitId?: string | null;
    habitOccurrenceAt?: Date | null;
    status: string;
  }
): Promise<void> {
  const { habitId, habitOccurrenceAt } = task;
  if (!habitId || !habitOccurrenceAt) return;
  try {
    if (!(await habitSlotsEnabled(userId))) return;
    const { timeZone } = await loadPerson(userId);
    const dateKey = occurrenceDayKey(habitOccurrenceAt, timeZone);
    // A habit cannot be kept in the future.
    if (dateKey > habitDayKey(newDate(), timeZone)) return;
    const date = habitDateFromKey(dateKey);
    if (task.status === TaskStatus.COMPLETED)
      await prisma.habitCompletion.createMany({
        data: [{ habitId, date }],
        skipDuplicates: true,
      });
    else await prisma.habitCompletion.deleteMany({ where: { habitId, date } });
    await publishRealtimeEventSafe(userId, "tasks-updated");
  } catch (error) {
    logFollow(userId, habitId, error);
  }
}

function logFollow(userId: string, habitId: string, error: unknown) {
  logger.error(
    "A habit and its place in the day were not ticked together",
    {
      userId,
      habitId,
      error: error instanceof Error ? error.message : String(error),
    },
    LOG_SOURCE
  );
}

/* ---------- the worker's half hour ---------- */

/**
 * "A missed day does nothing. No debt, no Overdue entry." A day that is over
 * leaves the lists: the row is archived, not deleted, so time spent on it
 * stays. One the person moved to today or later is theirs to do.
 */
export async function closeMissedDays(
  where: Prisma.TaskWhereInput,
  now: Date = newDate()
): Promise<number> {
  const rows = await prisma.task.findMany({
    where: {
      ...where,
      // The shortest day there is; the exact end is checked below.
      habitOccurrenceAt: { lt: newDate(now.getTime() - 23 * HOUR_MS) },
      status: { not: TaskStatus.COMPLETED },
      isArchived: false,
      trashedAt: null,
      somedayAt: null,
      focusSessions: { none: { endedAt: null } },
    },
    select: {
      id: true,
      habitOccurrenceAt: true,
      scheduledStart: true,
      user: { select: { userSettings: { select: { timeZone: true } } } },
    },
    orderBy: { habitOccurrenceAt: "asc" },
    take: MISSED_PER_RUN,
  });
  const over = rows.filter((row) => {
    const timeZone = normalizeUserTimeZone(row.user?.userSettings?.timeZone);
    const today = habitDayKey(now, timeZone);
    return (
      occurrenceDayKey(row.habitOccurrenceAt as Date, timeZone) < today &&
      (!row.scheduledStart || habitDayKey(row.scheduledStart, timeZone) < today)
    );
  });
  if (over.length === 0) return 0;
  const ids = over.map((row) => row.id);
  const { count } = await prisma.task.updateMany({
    where: { id: { in: ids }, status: { not: TaskStatus.COMPLETED } },
    data: { ...AWAY, archivedAt: now },
  });
  await prisma.scheduledBlock.deleteMany({
    where: { taskId: { in: ids }, task: { isArchived: true } },
  });
  return count;
}

/** One person's habits get the days they miss of the next seven. */
async function topUp(userId: string, now: Date): Promise<void> {
  const changed = await withUserLock("needt-habit-slots", userId, async () => {
    // What the setup or an older version made; the sweep closes our own.
    let any =
      (await closeMissedDays({ userId, habitId: { not: null } }, now)) > 0;
    const habits = await prisma.habit.findMany({
      where: { userId, ...LIVE_HABIT },
      orderBy: { createdAt: "asc" },
    });
    const person = await loadPerson(userId);
    for (const habit of habits)
      any = (await addDays(person, habit, now)).added || any;
    return any;
  });
  if (changed) planAgain(userId);
}

/**
 * The days go on, for people who used Needt in the last 14 days
 * (`User.lastActiveAt`, written at most hourly by every signed-in session).
 * Somebody with no such date has not been seen since it exists, and is left
 * out. One flag row is read while `habit_slots` was never turned on.
 */
export async function runHabitSlotSweep(now: Date = newDate()) {
  const flag = await prisma.featureFlag.findUnique({
    where: { key: HABIT_SLOTS },
    select: {
      enabled: true,
      overrides: { where: { enabled: true }, select: { userId: true } },
    },
  });
  const result = { missed: 0, people: 0, failed: 0 };
  if (!flag) return result;
  // Also after it was turned off, or what it left would stay open for ever.
  result.missed = await closeMissedDays({ source: HABIT_TASK_SOURCE }, now);
  if (!flag.enabled && flag.overrides.length === 0) return result;

  let after = "";
  for (;;) {
    const people = await prisma.user.findMany({
      where: {
        id: {
          gt: after,
          ...(flag.enabled ? {} : { in: flag.overrides.map((o) => o.userId) }),
        },
        lastActiveAt: {
          gte: newDate(now.getTime() - ACTIVE_DAYS * 24 * HOUR_MS),
        },
        habits: { some: LIVE_HABIT },
      },
      select: { id: true },
      orderBy: { id: "asc" },
      take: PEOPLE_PER_PAGE,
    });
    for (const { id } of people) {
      try {
        if (!(await habitSlotsEnabled(id))) continue;
        await topUp(id, now);
        result.people += 1;
      } catch (error) {
        result.failed += 1;
        logger.error(
          "Could not top up a person's habits",
          {
            userId: id,
            error: error instanceof Error ? error.message : String(error),
          },
          LOG_SOURCE
        );
      }
    }
    if (people.length < PEOPLE_PER_PAGE) return result;
    after = people[people.length - 1].id;
  }
}
