/**
 * "New tasks" (Settings → Your day): whether a task that names no time gets an
 * hour from the scheduler ("At a time", the default) or only a day ("Just the
 * day"). One `UserSettings.prefs` key; the server decides what it means for a
 * new task (`@/services/tasks/new-task-day`).
 */
import { addDays, dayLabel, weekday } from "@/lib/needt3/derive";
import type { V3Task } from "@/lib/needt3/map";
import { PLACEMENT_WORD, placementOf } from "@/lib/needt3/placement";
import { type DayFields, countsAsOverdue } from "@/lib/needt3/task-day";

export const NEW_TASKS_PREF = "newTasks";

export type NewTasksMode = "time" | "day";

export const NEW_TASKS_OPTIONS: readonly (readonly [NewTasksMode, string])[] = [
  ["time", "At a time"],
  ["day", "Just the day"],
];

export const NEW_TASKS_HINT =
  "Needt gives each task a day with room for it. A time you type, like “call at 5”, always stays.";

export function isNewTasksMode(value: unknown): value is NewTasksMode {
  return value === "time" || value === "day";
}

export function newTasksMode(
  prefs: Record<string, unknown> | null | undefined
): NewTasksMode {
  return prefs?.[NEW_TASKS_PREF] === "day" ? "day" : "time";
}

/** Beside the choice on a task that has a day and no time. */
export const JUST_THE_DAY_HINT = "A day, no time. Pick Auto to give it one";

const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Today", "Tomorrow" or "Mon 4 Jan". */
export function dayWord(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  const label = dayLabel(day);
  return label ? `${SHORT_DAYS[weekday(day)]} ${label}` : day;
}

/**
 * The head of the past days' open work. For a person on "Just the day" with
 * nothing truly late there it is "Left from …", with no count and no red; a
 * passed deadline or a missed hour is counted as overdue, as for anyone.
 */
export function lateHead(
  late: readonly DayFields[],
  today: string,
  justTheDay: boolean
): { left: string | null; count: number } {
  const count = justTheDay
    ? late.filter((t) => countsAsOverdue(t, today, true)).length
    : late.length;
  if (!justTheDay || count || !late.length) return { left: null, count };
  const yesterday = addDays(today, -1);
  return {
    left: late.every((t) => t.dueDate === yesterday)
      ? "Left from yesterday"
      : "Left from earlier",
    count: late.length,
  };
}

/**
 * The placement as a task's card says it. With "Just the day" a task that has
 * a day and no hour says the day, not "Not planned": nothing is missing.
 * `today` is given only for a person on "Just the day".
 */
export function placementWord(
  t: Pick<V3Task, "isFixed" | "auto" | "scheduledStart"> &
    Partial<Pick<V3Task, "dueDate">>,
  today: string | null
): string {
  const placement = placementOf(t);
  return placement === "off" && today && t.dueDate
    ? dayWord(t.dueDate, today)
    : PLACEMENT_WORD[placement];
}
