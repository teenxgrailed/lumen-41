import { runOp } from "@/services/ops";
import { scheduleAllTasksForUserDetailed } from "@/services/scheduling/TaskSchedulingService";
import {
  blockingEventWhere,
  pushedBlockExternalIds,
  resolveBusyFeedIds,
} from "@/services/scheduling/busy-feeds";
import { withUserLock } from "@/services/scheduling/user-schedule-lock";
import {
  type Prisma,
  SchedulingEnergyLevel,
  SchedulingTaskPriority,
  TaskReminderKind,
} from "@prisma/client";
import { createHash } from "node:crypto";

import { weekStart as weekOf } from "@/components/needt3/calendar/layout";

import { recordActivation } from "@/lib/activation-events";
import type { WorkspaceAccess } from "@/lib/auth/workspace-auth";
import {
  addCalendarDays,
  formatInTimeZone,
  fromZonedTime,
  newDate,
} from "@/lib/date-utils";
import { canCreateHabit } from "@/lib/entitlements";
import { normalizeUserTimeZone } from "@/lib/habit-completion-date";
import { logger } from "@/lib/logger";
import { HABIT_TASK_SOURCE, SETUP_TASK_SOURCE } from "@/lib/plan-limits";
import { prisma } from "@/lib/prisma";
import { ensureDefaultWorkSchedule } from "@/lib/work-schedules";
import { type WeekHours } from "@/lib/work-week";
import { saveWeekHours } from "@/lib/work-week-server";

import { type OnboardingAnswers, onboardingAnswersSchema } from "./answers";
import { areaById } from "./catalog";
import { hhmm } from "./format";
import {
  type OwnPlace,
  type PlanEvent,
  type PlannedTask,
  type WeekPlan,
  firstPlanDay,
  nextWeekStart,
  planWeek,
  scheduleName,
  scheduleTable,
  toEngineDay,
  weekdayOf,
} from "./plan";

const LOG_SOURCE = "OnboardingService";
export const ONBOARDING_SOURCE = SETUP_TASK_SOURCE;

const FEED_NAMES: Record<string, string> = {
  GOOGLE: "Google Calendar",
  OUTLOOK: "Outlook",
  CALDAV: "iCloud Calendar",
};

/** `UserSettings.prefs` key: what the last commit wrote. */
const COMMIT_PREF = "onboardingCommit";
/** `UserSettings.prefs` key: the habits onboarding itself made. */
const HABITS_PREF = "onboardingHabits";
/** How long after a commit another one still counts as the same run. */
const SAME_RUN_MS = 24 * 60 * 60 * 1000;

interface CommitRecord {
  /** Hash of the answers that were written. */
  answers: string;
  at: string;
  result: CommitResult;
}

const answersKey = (a: OnboardingAnswers) =>
  createHash("sha256").update(JSON.stringify(a)).digest("hex");

function recentCommit(prefs: unknown, now: Date): CommitRecord | null {
  const record = (prefs as { [COMMIT_PREF]?: CommitRecord } | null)?.[
    COMMIT_PREF
  ];
  if (!record?.result) return null;
  const age = now.getTime() - Date.parse(record.at);
  return age >= 0 && age < SAME_RUN_MS ? record : null;
}

/**
 * A first week: the account never finished any onboarding and holds no task of
 * its own. Only such a plan starts from now; an account that has run this
 * before, or already plans here, gets next week as it always did. It stays a
 * first week for a day after it was written, so that "Try again" or a second
 * tab lands in the same week.
 */
export async function isFirstWeek(
  userId: string,
  now: Date = newDate()
): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      onboardingCompletedAt: true,
      userSettings: { select: { prefs: true } },
    },
  });
  if (!user) return false;
  const stored = user.userSettings?.prefs;
  if (
    user.onboardingCompletedAt &&
    !recentCommit(stored, now)?.result.firstWeek
  )
    return false;
  const prefs = stored as { onboarded?: unknown } | null;
  if (prefs?.onboarded === true) return false;
  const own = await prisma.task.findFirst({
    where: {
      userId,
      isSample: false,
      /* What an earlier, unfinished run wrote is not theirs yet. */
      OR: [
        { source: null },
        { source: { notIn: [ONBOARDING_SOURCE, HABIT_TASK_SOURCE] } },
      ],
    },
    select: { id: true },
  });
  return !own;
}

/**
 * The person's real calendar for the week being planned, or null when no
 * calendar is connected (then the plan uses the sample calendar and says so).
 * Same filters the account's own scheduler uses: enabled feeds, no all-day,
 * no free/declined, no echoes of task blocks we pushed.
 */
export async function loadWeekEvents(
  userId: string,
  weekStart: Date,
  timeZone: string
): Promise<{ events: PlanEvent[]; calendarName: string } | null> {
  const feeds = await prisma.calendarFeed.findMany({
    where: { userId, enabled: true, type: { not: "LOCAL" } },
    select: { type: true },
  });
  if (feeds.length === 0) return null;
  const settings = await prisma.autoScheduleSettings.findUnique({
    where: { userId },
    select: { excludedCalendars: true },
  });
  const feedIds = await resolveBusyFeedIds(userId, settings?.excludedCalendars);
  const weekEnd = addCalendarDays(weekStart, 7, timeZone);
  const pushed = await pushedBlockExternalIds(userId);
  const rows = await prisma.calendarEvent.findMany({
    where: {
      archivedAt: null,
      allDay: false,
      ...blockingEventWhere,
      feedId: { in: feedIds },
      feed: { userId, enabled: true },
      start: { lt: weekEnd },
      end: { gt: weekStart },
    },
    select: {
      title: true,
      start: true,
      end: true,
      externalEventId: true,
    },
    orderBy: { start: "asc" },
    take: 500,
  });
  const events: PlanEvent[] = [];
  for (const row of rows) {
    if (row.externalEventId && pushed.has(row.externalEventId)) continue;
    for (let day = 0; day < 7; day++) {
      const dayStart = addCalendarDays(weekStart, day, timeZone);
      const dayEnd = addCalendarDays(weekStart, day + 1, timeZone);
      if (row.end <= dayStart || row.start >= dayEnd) continue;
      const hourOf = (d: Date) => {
        const [h, m] = formatInTimeZone(d, timeZone, "HH:mm")
          .split(":")
          .map(Number);
        return h + m / 60;
      };
      events.push({
        day: weekdayOf(dayStart, timeZone),
        start: row.start > dayStart ? hourOf(row.start) : 0,
        end: row.end < dayEnd ? hourOf(row.end) : 24,
        title: row.title.slice(0, 60),
      });
    }
  }
  const names = [
    ...new Set(feeds.map((f) => FEED_NAMES[f.type] ?? "Calendar")),
  ];
  return { events, calendarName: names.join(" and ") };
}

/** The plan for these answers: the real calendar when signed in with one. */
export async function previewWeek(input: {
  answers: OnboardingAnswers;
  userId: string | null;
  timeZone: string;
  seed?: number;
  now?: Date;
  /** Already known by the caller; read from the account when left out. */
  firstWeek?: boolean;
}): Promise<WeekPlan> {
  const timeZone = normalizeUserTimeZone(input.timeZone);
  const now = input.now ?? newDate();
  /* A visitor without an account yet is about to have their first week. */
  const fromNow =
    input.firstWeek ??
    (input.userId ? await isFirstWeek(input.userId, now) : true);
  const real = input.userId
    ? await loadWeekEvents(
        input.userId,
        fromNow
          ? firstPlanDay(input.answers, now, timeZone)
          : nextWeekStart(now, timeZone),
        timeZone
      )
    : null;
  return planWeek({
    answers: input.answers,
    /* Nobody's calendar yet: an empty one, never made-up meetings. */
    events: real?.events ?? [],
    calendarName: real?.calendarName ?? null,
    timeZone,
    seed: input.seed ?? input.answers.seed,
    now,
    fromNow,
  });
}

export async function readSavedAnswers(
  userId: string
): Promise<OnboardingAnswers | null> {
  const row = await prisma.userSettings.findUnique({
    where: { userId },
    select: { onboarding: true },
  });
  if (!row?.onboarding) return null;
  const parsed = onboardingAnswersSchema.safeParse(row.onboarding);
  return parsed.success ? parsed.data : null;
}

export async function saveAnswers(
  userId: string,
  answers: OnboardingAnswers,
  timeZone: string
) {
  const json = answers as unknown as Prisma.InputJsonValue;
  await prisma.userSettings.upsert({
    where: { userId },
    update: { onboarding: json },
    create: {
      userId,
      timeZone: normalizeUserTimeZone(timeZone),
      onboarding: json,
    },
  });
}

function weekHoursOf(a: OnboardingAnswers): WeekHours {
  const clamp = (h: number) => hhmm(Math.min(23.5, h));
  const table = scheduleTable(a);
  return Array.from({ length: 7 }, (_, day) => {
    const d = (day + 6) % 7; // engine Sunday-first -> design Monday-first
    const on = a.workdays.includes(d);
    const [s, e] = table.hoursOf(d);
    return {
      day,
      on,
      ranges: on ? [{ start: clamp(s), end: clamp(e) }] : [],
    };
  });
}

export interface CommitResult {
  weekStart: string;
  tasks: number;
  habits: number;
  /** Habits the plan did not allow; their weeks were written as plain tasks. */
  habitsAsTasks: number;
  projects: number;
  /** Placed by the account's own scheduler after the write. */
  placed: number;
  unplaced: number;
  lunch: boolean;
  /** This account's first week: it starts from the nearest time left. */
  firstWeek: boolean;
  /** Whether everything written falls after the person's current week. */
  nextWeek: boolean;
  /** Where the calendar should open when this week holds none of the tasks:
      the first day that does (yyyy-MM-dd), else null. */
  opensOn: string | null;
  /** The first day of that day's week, by the person's own week start. */
  opensWeek: string | null;
}

interface CommitInput {
  userId: string;
  workspace: WorkspaceAccess;
  answers: OnboardingAnswers;
  timeZone: string;
  now?: Date;
}

/**
 * The answer to "What should we call you?" becomes the account's name when the
 * account has none of its own: sign-up by email fills in the part before the
 * "@". A name from Google or Apple, or one typed in Settings, stays.
 */
async function keepGivenName(userId: string, given: string): Promise<void> {
  const name = given.trim();
  if (!name) return;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { name: true, email: true },
  });
  const current = user?.name?.trim();
  if (!user || (current && current !== user.email?.split("@")[0])) return;
  await prisma.user.update({ where: { id: userId }, data: { name } });
}

/**
 * Writes the first week for real: settings, work schedules, projects, habits
 * and tasks, then runs the account's own scheduler over them. Safe to run
 * again: the same answers within a day write nothing and report what the first
 * run did; other answers replace the rows an earlier run made (source
 * "onboarding", still open). A habit an earlier run made is brought up to date
 * rather than made again.
 */
export async function commitOnboarding(
  input: CommitInput
): Promise<CommitResult> {
  /* One at a time per person: a second tab, or "Try again" while the first
     request still runs, must see what the first one wrote. */
  return withUserLock("needt-onboarding", input.userId, () => writeWeek(input));
}

/** The result of an identical commit whose rows are still there. */
async function writtenBefore(
  userId: string,
  workspaceId: string,
  key: string,
  now: Date
): Promise<CommitResult | null> {
  const settings = await prisma.userSettings.findUnique({
    where: { userId },
    select: { prefs: true },
  });
  const record = recentCommit(settings?.prefs, now);
  if (record?.answers !== key) return null;
  if (record.result.tasks > 0) {
    const kept = await prisma.task.findFirst({
      where: {
        userId,
        workspaceId,
        source: ONBOARDING_SOURCE,
        trashedAt: null,
      },
      select: { id: true },
    });
    if (!kept) return null;
  }
  return record.result;
}

/**
 * Writes one `prefs` key, merged by Postgres in one statement, so a preference
 * saved at the same moment by the app is not written over.
 */
async function mergePref(userId: string, key: string, value: unknown) {
  const patch = JSON.stringify({ [key]: value });
  await prisma.$executeRaw`
    UPDATE "UserSettings"
    SET "prefs" = COALESCE("prefs", '{}'::jsonb) || ${patch}::jsonb
    WHERE "userId" = ${userId}`;
}

async function onboardingHabitIds(userId: string): Promise<string[]> {
  const settings = await prisma.userSettings.findUnique({
    where: { userId },
    select: { prefs: true },
  });
  const ids = (settings?.prefs as { [HABITS_PREF]?: unknown } | null)?.[
    HABITS_PREF
  ];
  return Array.isArray(ids)
    ? ids.filter((id): id is string => typeof id === "string")
    : [];
}

/**
 * What the setup showed about a task's day and hour, as the columns of the
 * row. Nothing for a task the scheduler places freely.
 *
 * - a time the person wrote: it stands there, pinned;
 * - "Just the day": the day shown and no hour, and the scheduler leaves it;
 * - a day the person wrote: not before that day, the hour is the scheduler's.
 */
export function placeOf(
  t: Pick<PlannedTask, "said" | "minutes">,
  shown: Pick<OwnPlace, "date"> | undefined,
  justTheDay: boolean,
  start: Date,
  timeZone: string
): Partial<Prisma.TaskUncheckedCreateInput> {
  const off = { autoScheduled: false, isAutoScheduled: false };
  const midnight = (day: string) => fromZonedTime(`${day}T00:00:00`, timeZone);
  if (t.said?.time) {
    const day = midnight(t.said.day);
    const at = fromZonedTime(`${t.said.day}T${t.said.time}:00`, timeZone);
    return {
      ...off,
      dueDate: day,
      availableFrom: day,
      scheduledStart: at,
      scheduledEnd: newDate(at.getTime() + t.minutes * 60_000),
      scheduleLocked: true,
    };
  }
  if (justTheDay) {
    const day = shown ? midnight(shown.date) : start;
    return { ...off, dueDate: day, availableFrom: day };
  }
  if (t.said) {
    const day = midnight(t.said.day);
    return { dueDate: day, availableFrom: day };
  }
  return {};
}

async function writeWeek(input: CommitInput): Promise<CommitResult> {
  const { userId, workspace, answers: a } = input;
  const now = input.now ?? newDate();
  const timeZone = normalizeUserTimeZone(input.timeZone);
  const key = answersKey(a);
  const before = await writtenBefore(userId, workspace.workspaceId, key, now);
  if (before) return before;
  const firstWeek = await isFirstWeek(userId, now);
  const weekStart = firstWeek
    ? firstPlanDay(a, now, timeZone)
    : nextWeekStart(now, timeZone);
  const plan = await previewWeek({
    answers: a,
    userId,
    timeZone,
    now,
    firstWeek,
  });
  const table = scheduleTable(a);
  const workspaceId = workspace.workspaceId;

  await saveAnswers(userId, a, timeZone);
  const stored = await prisma.userSettings.findUnique({
    where: { userId },
    select: { timeZone: true },
  });
  if (!stored?.timeZone || ["UTC", "Etc/UTC"].includes(stored.timeZone)) {
    await prisma.userSettings.update({
      where: { userId },
      data: { timeZone },
    });
  }

  /* Work hours: the default schedule, then one per kind and part of day. */
  await saveWeekHours(userId, weekHoursOf(a));
  const defaultSchedule = await ensureDefaultWorkSchedule(prisma, userId);
  const scheduleIds = new Map<string, string>();
  scheduleIds.set("work:", defaultSchedule.id);
  const ensureSchedule = async (
    kind: "work" | "life",
    part: "" | "m" | "a" | "e"
  ) => {
    const key = `${kind}:${part}`;
    const known = scheduleIds.get(key);
    if (known) return known;
    const map = table.byKey[key] ?? {};
    const name = scheduleName(kind, part);
    const windows = Object.entries(map).map(([day, w]) => ({
      dayOfWeek: Number(day),
      startTime: w.start,
      endTime: w.end,
      sortOrder: 0,
    }));
    const existing = await prisma.workSchedule.findFirst({
      where: { userId, name },
      select: { id: true },
    });
    const row = existing
      ? await prisma.workSchedule.update({
          where: { id: existing.id },
          data: {
            windows: { deleteMany: {}, create: windows },
          },
          select: { id: true },
        })
      : await prisma.workSchedule.create({
          data: {
            userId,
            name,
            timeZone,
            isDefault: false,
            windows: { create: windows },
          },
          select: { id: true },
        });
    scheduleIds.set(key, row.id);
    return row.id;
  };

  await prisma.schedulingPreferences.upsert({
    where: { userId },
    update: {
      bufferMinutes: a.buffer,
      minBreakMinutes: Math.min(15, a.buffer),
      hardStopTime: hhmm(Math.min(23.5, table.latestEnd)),
    },
    create: {
      userId,
      bufferMinutes: a.buffer,
      minBreakMinutes: Math.min(15, a.buffer),
      hardStopTime: hhmm(Math.min(23.5, table.latestEnd)),
    },
  });
  await prisma.autoScheduleSettings.updateMany({
    where: { userId },
    data: { bufferMinutes: a.buffer },
  });

  /* Lunch is protected time, the way Settings -> Your day keeps it. */
  let lunch = false;
  if (a.lunch) {
    try {
      await runOp(
        "personal.set_default",
        {
          kind: "lunch",
          enabled: true,
          at: "12:00",
          minutes: 60,
          days: table.days.map(toEngineDay),
        },
        { userId, workspace, actor: "user" }
      );
      lunch = true;
    } catch (error) {
      logger.warn(
        "Lunch default could not be written",
        { error: error instanceof Error ? error.message : String(error) },
        LOG_SOURCE
      );
    }
  }

  /* Reminders. */
  await prisma.notificationSettings.upsert({
    where: { userId },
    update: { dailyPlan: a.reminders === "brief" },
    create: { userId, dailyPlan: a.reminders === "brief" },
  });

  /* Earlier onboarding rows that are still open are ours to replace. */
  const old = { userId, source: ONBOARDING_SOURCE, status: "todo" };
  await prisma.task.deleteMany({ where: { ...old, workspaceId } });

  /* One project per area, in the area's own colour. */
  const projectIds = new Map<string, string>();
  for (const id of a.areas) {
    const area = areaById(id);
    if (!area) continue;
    const found = await prisma.project.findFirst({
      where: { workspaceId, name: area.name, status: "active" },
      select: { id: true },
    });
    const project =
      found ??
      (await prisma.project.create({
        data: {
          name: area.name,
          color: area.color,
          userId,
          workspaceId,
          status: "active",
        },
        select: { id: true },
      }));
    projectIds.set(id, project.id);
  }

  let tasks = 0;
  let habits = 0;
  let habitsAsTasks = 0;
  const reminderRows: Prisma.TaskReminderCreateManyInput[] = [];
  /* Only habits onboarding made are its to change: one the person made with
     the same name gets no tasks, days or history from here. */
  const ownHabits = await onboardingHabitIds(userId);
  const usedHabits = new Set<string>();
  const room = await canCreateHabit(userId);
  let habitSlots = room.remaining === null ? Infinity : room.remaining;

  for (const t of plan.tasks) {
    const scheduleId = await ensureSchedule(t.kind, t.part);
    const common = {
      title: t.title,
      status: "todo",
      duration: t.minutes,
      estimatedMinutes: t.minutes,
      maxChunkMinutes: a.maxBlock,
      energyRequired: t.focusy
        ? SchedulingEnergyLevel.HIGH
        : SchedulingEnergyLevel.MEDIUM,
      priorityLevel: t.priority as SchedulingTaskPriority,
      userId,
      workspaceId,
      assigneeId: userId,
      scheduleId,
      projectId: projectIds.get(t.area) ?? null,
      autoScheduled: true,
      isAutoScheduled: true,
      source: ONBOARDING_SOURCE,
    };
    /* A habit an earlier run made is used again, with these answers' days.
       Never twice in one run: two entries of one name are two habits. */
    const known =
      t.habit && ownHabits.length
        ? await prisma.habit.findFirst({
            where: {
              id: { in: ownHabits.filter((id) => !usedHabits.has(id)) },
              userId,
              workspaceId,
              title: t.title,
              archivedAt: null,
              isActive: true,
            },
            orderBy: { createdAt: "asc" },
            select: { id: true },
          })
        : null;
    const cadence = {
      targetOccurrencesPerWeek: Math.min(7, Math.max(1, t.n)),
      daysOfWeek: [...new Set(t.targets.map(toEngineDay))].sort(),
      estimatedMinutes: t.minutes,
      scheduleId,
    };
    let habitId: string | null = null;
    if (known) {
      await prisma.habit.update({ where: { id: known.id }, data: cadence });
      habitId = known.id;
      habits += 1;
    } else if (t.habit && habitSlots > 0) {
      const habit = await prisma.habit.create({
        data: {
          ...cadence,
          userId,
          workspaceId,
          title: t.title,
          energyRequired: common.energyRequired,
          priority: common.priorityLevel,
          projectId: common.projectId,
          color: areaById(t.area)?.color ?? null,
        },
        select: { id: true },
      });
      habitId = habit.id;
      habitSlots -= 1;
      habits += 1;
      /* Noted at once, so a run that stops half way still knows its own. */
      ownHabits.push(habit.id);
      await mergePref(userId, HABITS_PREF, ownHabits.slice(-50));
    } else if (t.habit) habitsAsTasks += 1;
    if (habitId) usedHabits.add(habitId);

    const where = plan.own.find((o) => o.id === t.id);
    for (const { offset, part } of t.slots) {
      const start = addCalendarDays(weekStart, offset, timeZone);
      /* A day of that habit already ticked (or still open elsewhere) stays. */
      if (
        known &&
        (await prisma.task.findFirst({
          where: { habitId: known.id, habitOccurrenceAt: start },
          select: { id: true },
        }))
      )
        continue;
      const created = await prisma.task.create({
        data: {
          ...common,
          scheduleId: await ensureSchedule(t.kind, part),
          availableFrom: start,
          ...(a.examples.includes(t.id) ? { isSample: true } : {}),
          ...placeOf(t, where, a.timing === "day", start, timeZone),
          ...(t.habit
            ? { deadline: addCalendarDays(weekStart, offset + 1, timeZone) }
            : {}),
          ...(habitId ? { habitId, habitOccurrenceAt: start } : {}),
        },
        select: { id: true },
      });
      tasks += 1;
      if (
        (a.reminders === "5" || a.reminders === "0") &&
        (a.timing === "time" || t.said?.time)
      ) {
        reminderRows.push({
          userId,
          taskId: created.id,
          kind: TaskReminderKind.BEFORE_START,
          offsetMinutes: a.reminders === "5" ? 5 : 0,
          channels: ["push", "email"],
        });
      }
    }
  }
  if (reminderRows.length)
    await prisma.taskReminder.createMany({
      data: reminderRows,
      skipDuplicates: true,
    });

  await prisma.user.update({
    where: { id: userId },
    data: { onboardingUses: a.areas, onboardingCompletedAt: now },
  });
  await keepGivenName(userId, a.name);
  /* The choice on the second screen holds for the next tasks too; Settings,
     Your day shows it. */
  if (a.timing === "day") await mergePref(userId, "newTasks", "day");
  /* Once, after the commit has written: the week's tasks are the account's
     first. Not per task, and not before the write succeeded. */
  if (tasks > 0) {
    recordActivation("task_created", userId, { source: "onboarding" });
  }

  /* The account's own scheduler places what was written. */
  let placed = 0;
  let unplaced = 0;
  /* The person's own week (Monday or Sunday first), which the calendar opens
     on: when it holds none of the tasks, open the first day that does. */
  const settings = await prisma.userSettings.findUnique({
    where: { userId },
    select: { weekStartDay: true },
  });
  const startDay =
    settings?.weekStartDay === "sunday" ? "sunday" : ("monday" as const);
  const dateOf = (d: Date) => formatInTimeZone(d, timeZone, "yyyy-MM-dd");
  const thisWeek = weekOf(dateOf(now), startDay);
  const later = (d: Date) => weekOf(dateOf(d), startDay) > thisWeek;
  let opensOn: string | null = null;
  let nextWeek = later(weekStart);
  try {
    await scheduleAllTasksForUserDetailed(userId, { workspaceId });
    /* A first week can reach a second one: a repeat that no longer fitted
       into today waits there. */
    const end = addCalendarDays(weekStart, firstWeek ? 14 : 7, timeZone);
    const mine = await prisma.task.findMany({
      where: { userId, workspaceId, source: ONBOARDING_SOURCE },
      select: { scheduledStart: true },
    });
    placed = mine.filter(
      (m) =>
        m.scheduledStart &&
        m.scheduledStart >= weekStart &&
        m.scheduledStart < end
    ).length;
    unplaced = mine.length - placed;
    if (firstWeek) {
      const first = mine
        .flatMap((m) => (m.scheduledStart ? [m.scheduledStart] : []))
        .filter((at) => at >= weekStart)
        .sort((x, y) => x.getTime() - y.getTime())[0];
      if (first) {
        nextWeek = later(first);
        if (nextWeek) opensOn = dateOf(first);
      }
    }
  } catch (error) {
    logger.error(
      "Scheduling after onboarding failed",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    unplaced = tasks;
  }

  const result: CommitResult = {
    weekStart: plan.weekStart,
    tasks,
    habits,
    habitsAsTasks,
    projects: projectIds.size,
    placed,
    unplaced,
    lunch,
    firstWeek,
    nextWeek,
    opensOn,
    opensWeek: opensOn ? weekOf(opensOn, startDay) : null,
  };
  const record: CommitRecord = {
    answers: key,
    at: now.toISOString(),
    result,
  };
  await mergePref(userId, COMMIT_PREF, record);
  return result;
}
