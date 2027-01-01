import { habitDayKey } from "@/lib/habit-completion-date";
import { addDays } from "@/lib/needt3/derive";
import { isoToDay, isoToStamp } from "@/lib/needt3/map";
import { taskDay } from "@/lib/needt3/task-day";

/** Tasks → Upcoming reaches this far (`UPCOMING_DAYS` of the Tasks screen). */
export const UPCOMING_REACH_DAYS = 6;

/**
 * Where the person finds a task on their screens, by the rule the screens
 * themselves use (task-day.ts). An assistant that has just made a task says it
 * with this; most tasks land tomorrow or later, and Today then looks empty.
 */
export function whereShown(
  task: {
    dueDate: Date | null;
    scheduledStart: Date | null;
    recurrenceRule?: string | null;
  },
  timeZone: string,
  now: Date
): string {
  const today = habitDayKey(now, timeZone);
  const stamp = isoToStamp(task.scheduledStart?.toISOString(), timeZone);
  const day = taskDay(
    {
      dueDate: isoToDay(task.dueDate?.toISOString(), timeZone),
      scheduledStart: stamp,
      repeat: task.recurrenceRule ?? null,
    },
    today
  );
  if (!day) return "Tasks → Inbox: it has no day yet.";
  const at = stamp?.slice(0, 10) === day ? ` at ${stamp.slice(11, 16)}` : "";
  if (day < today) return "Tasks → Today, under Overdue.";
  if (day === today) return `Home and Tasks → Today${at}.`;
  if (day <= addDays(today, UPCOMING_REACH_DAYS)) {
    return `Tasks → Upcoming, ${day}${at}. Not in Today.`;
  }
  return `Tasks → All Tasks, ${day}${at}. Not in Today or Upcoming yet.`;
}
