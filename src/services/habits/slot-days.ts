import { addMinutes, fromZonedTime, newDate } from "@/lib/date-utils";
import {
  habitDateFromKey,
  habitDateKey,
  habitDayKey,
} from "@/lib/habit-completion-date";

/**
 * Which days a habit holds a place on, and where. Pure: the clock and the zone
 * are arguments; `slots.ts` does the reading and the writing.
 */

/** A habit's places are kept this many days ahead, today included. */
export const SLOT_DAYS = 7;

const DAY_MS = 86_400_000;
/** Monday first; 0 = Sunday. */
const WEEK: readonly number[] = [1, 2, 3, 4, 5, 6, 0];
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

export const addDaysToKey = (key: string, days: number) =>
  habitDateKey(newDate(habitDateFromKey(key).getTime() + days * DAY_MS));

/**
 * The weekdays (0 = Sunday) a habit runs on, as its card and its reminder read
 * them: the chosen days, or every day when none are chosen. "3 times a week"
 * names no days, so it gets the same ones every week, spread over it: Monday,
 * Wednesday and Friday. Up to five times it stays off the weekend, where most
 * people have no work hours and a habit with no time would find no room; the
 * day the calendar's week starts on has no say in it.
 */
export function slotWeekdays(habit: {
  daysOfWeek: readonly number[];
  quota: number | null;
}): Set<number> {
  const chosen = WEEK.filter((day) => habit.daysOfWeek.includes(day));
  const all = chosen.length ? chosen : WEEK;
  const times = habit.quota ?? all.length;
  const runs = chosen.length || times > 5 ? all : WEEK.slice(0, 5);
  if (times >= runs.length) return new Set(runs);
  const step = times > 1 ? (runs.length - 1) / (times - 1) : 0;
  return new Set(
    Array.from({ length: times }, (_, i) => runs[Math.round(i * step)])
  );
}

/** The days (yyyy-MM-dd) the habit runs on, from `todayKey` on. */
export function slotDayKeys(
  habit: { daysOfWeek: readonly number[]; quota: number | null },
  todayKey: string
): string[] {
  const weekdays = slotWeekdays(habit);
  return Array.from({ length: SLOT_DAYS }, (_, i) =>
    addDaysToKey(todayKey, i)
  ).filter((key) => weekdays.has(habitDateFromKey(key).getUTCDay()));
}

/**
 * The day an occurrence belongs to. It is stored as the midnight its day began
 * with; read at noon, it stays on that day after the person moves to another
 * zone, so no day gets a second occurrence.
 */
export const occurrenceDayKey = (occurrenceAt: Date, timeZone: string) =>
  habitDayKey(newDate(occurrenceAt.getTime() + DAY_MS / 2), timeZone);

/** When the day starts in the zone: the occurrence's half of the unique key. */
export const occurrenceAtOf = (dayKey: string, timeZone: string) =>
  fromZonedTime(`${dayKey}T00:00:00`, timeZone);

/** The habit's own time on that day, or null when it has none. */
export function slotStart(
  at: string | null,
  dayKey: string,
  timeZone: string
): Date | null {
  return at && TIME_OF_DAY.test(at)
    ? fromZonedTime(`${dayKey}T${at}:00`, timeZone)
    : null;
}

/**
 * How one occurrence stands in the plan. With a time it is a fixed task, as one
 * typed "at 5". Without, the scheduler finds the hour, on that day or not at
 * all: the limit is hard. It is 23:59 and not midnight, because the scheduler
 * reads midnight UTC as the whole of the day that follows.
 *
 * `noSlot` keeps one that has no hour (yet) out of every list; the scheduler
 * clears it when it finds one.
 */
export function slotPlacement(
  habit: { at: string | null; estimatedMinutes: number },
  dayKey: string,
  timeZone: string
) {
  const start = slotStart(habit.at, dayKey, timeZone);
  return {
    availableFrom: occurrenceAtOf(dayKey, timeZone),
    deadline: fromZonedTime(`${dayKey}T23:59:00`, timeZone),
    hardDeadline: true,
    dueDate: null,
    scheduledStart: start,
    scheduledEnd: start && addMinutes(start, habit.estimatedMinutes),
    scheduleLocked: start !== null,
    isAutoScheduled: start === null,
    autoScheduled: start === null,
    noSlot: start === null,
  };
}
