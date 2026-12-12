/**
 * The day-plan touches' clock, kept apart from the sender so the habit pushes
 * can ask "is the evening touch due?" without loading the channel adapters.
 */
import { formatInTimeZone, newDate } from "@/lib/date-utils";

/** Same catch-up window as the habit evening push. */
export const TOUCH_WINDOW_MIN = 30;
export const DEFAULT_TIMES = { morning: "08:00", evening: "21:00" } as const;
export const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

export const minutesOf = (hhmm: string) =>
  Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** True for a zone Intl knows; a stored bad zone is skipped, never guessed. */
export function isValidZone(zone: string | null | undefined): zone is string {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone }).format(newDate());
    return true;
  } catch {
    return false;
  }
}

/** Minutes since local midnight and the local day key, in the given zone. */
export function localMoment(now: Date, timeZone: string) {
  const [hour, minute] = formatInTimeZone(now, timeZone, "HH:mm")
    .split(":")
    .map(Number);
  return {
    dayKey: formatInTimeZone(now, timeZone, "yyyy-MM-dd"),
    minutes: hour * 60 + minute,
  };
}

/** `time` up to (not including) `time` + 30 minutes on the local clock. */
export function inTouchWindow(minutes: number, time: string): boolean {
  if (!TIME_OF_DAY.test(time)) return false;
  const start = minutesOf(time);
  return minutes >= start && minutes < start + TOUCH_WINDOW_MIN;
}
