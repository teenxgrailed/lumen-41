/**
 * The one rule for what "Just the day" (Settings → Your day) does to a NEW
 * task. Every place that creates a task for a person asks here: the app and
 * documents (`POST /api/tasks`), the connector and API
 * (`POST /api/connect/tasks`), the ops layer (`task.create`) and chat.
 *
 * A task that names no time gets a day and no hour, and the scheduler stays
 * off it, so it does not count against the plan's auto-scheduled tasks. No day
 * named: the first day from today with room, by the same measure as
 * `task.spread`. Existing tasks are never touched.
 */
import {
  SPREAD_DEFAULT_DAYS,
  spreadAcrossDays,
  spreadMinutes,
} from "@/services/scheduling/spread";
import { loadSpreadDays } from "@/services/scheduling/spread-capacity";
import type { Prisma } from "@prisma/client";

import type { WorkspaceAccess } from "@/lib/auth/workspace-auth";
import { formatInTimeZone, fromZonedTime, newDate } from "@/lib/date-utils";
import { normalizeUserTimeZone } from "@/lib/habit-completion-date";
import { logger } from "@/lib/logger";
import { newTasksMode } from "@/lib/needt3/new-tasks";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "new-task-day";

export interface NewTaskDayInput {
  /** Whose preference and whose calendar. */
  userId: string;
  workspace?: WorkspaceAccess;
  /**
   * The caller named a time, pinned it, or said itself whether the scheduler
   * places it: honoured as it came.
   */
  decided?: boolean;
  /** The day the caller named; null says "no day", undefined says nothing. */
  dueDate?: Date | null;
  /** The app put today there because nobody named a day. */
  dayByDefault?: boolean;
  /** A deadline with no day of its own is the day. */
  deadline?: Date | null;
  minutes?: number | null;
  /** A roadmap stage or a step of one: it waits its turn, with no day. */
  noDay?: boolean;
  /** The caller's transaction, so tasks made together see each other. */
  db?: Pick<Prisma.TransactionClient, "userSettings" | "task">;
}

export interface JustTheDay {
  isAutoScheduled: false;
  autoScheduled: false;
  dueDate?: Date;
  availableFrom?: Date;
}

/** Whether the person is on "Just the day". */
export async function wantsNoHours(
  userId: string,
  db: Pick<Prisma.TransactionClient, "userSettings"> = prisma
) {
  const settings = await db.userSettings.findUnique({
    where: { userId },
    select: { prefs: true },
  });
  return (
    newTasksMode(
      settings?.prefs as Record<string, unknown> | null | undefined
    ) === "day"
  );
}

/** What to write over a new task's own columns; null = leave them alone. */
export async function justTheDay(
  input: NewTaskDayInput
): Promise<JustTheDay | null> {
  if (input.decided) return null;
  try {
    return await dayFor(input);
  } catch (error) {
    // A preference must never cost the person the task: create it as before.
    logger.warn(
      "Could not apply the New tasks preference",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return null;
  }
}

async function dayFor(input: NewTaskDayInput): Promise<JustTheDay | null> {
  const db = input.db ?? prisma;
  const settings = await db.userSettings.findUnique({
    where: { userId: input.userId },
    select: { prefs: true, timeZone: true },
  });
  const prefs = settings?.prefs as Record<string, unknown> | null | undefined;
  if (newTasksMode(prefs) !== "day") return null;

  const off = { isAutoScheduled: false, autoScheduled: false } as const;
  if (input.noDay) return off;
  if (!input.dayByDefault) {
    if (input.dueDate || input.dueDate === null) return off;
    if (input.deadline) return { ...off, dueDate: input.deadline };
  }

  const timeZone = normalizeUserTimeZone(settings?.timeZone);
  const now = newDate();
  const today = formatInTimeZone(now, timeZone, "yyyy-MM-dd");
  const days = await loadSpreadDays({
    userId: input.userId,
    workspace: input.workspace,
    timeZone,
    today,
    days: SPREAD_DEFAULT_DAYS,
    now,
    exclude: new Set(),
    db,
  });
  const plan = spreadAcrossDays(
    [{ id: "new", minutes: spreadMinutes({ duration: input.minutes }) }],
    days
  );
  // Nothing in the week has room: today, where it would have gone before.
  const day = fromZonedTime(
    `${plan.placed[0]?.date ?? today}T00:00:00`,
    timeZone
  );
  return { ...off, dueDate: day, availableFrom: day };
}
