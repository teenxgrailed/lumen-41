import { addDays, weekday } from "./derive";
import type { V3Task } from "./map";
import { scheduledDay } from "./task-day";

const NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A new task got its time on another day than the one it was typed for. */
export interface Landed {
  /** The day it was typed for. */
  from: string;
  /** The day it stands on. */
  day: string;
  /** "Planned for Mon 09:00". */
  label: string;
}

/**
 * Typed for `from` in the evening or on a day off, a task gets the next
 * working hour there is. The words are said from `today`, not from the day it
 * was typed for. Null while it has no time, and when it stands on the
 * day it was typed for.
 */
export function landedAway(
  t: Pick<V3Task, "scheduledStart">,
  from: string,
  today: string
): Landed | null {
  const day = scheduledDay(t);
  if (!day || !t.scheduledStart || day === from) return null;
  const clock = t.scheduledStart.slice(11, 16);
  const name =
    day === today
      ? "today"
      : day === addDays(today, 1)
        ? "tomorrow"
        : day > today && day < addDays(today, 7)
          ? NAMES[weekday(day)]
          : `${NAMES[weekday(day)]} ${Number(day.slice(8))}`;
  return { from, day, label: `Planned for ${name} ${clock}` };
}

/* The calendar on screen follows; with none on screen nobody listens, so a
   calendar opened later does not jump. */
const listeners = new Set<(landed: Landed) => void>();

export function onLanded(listener: (landed: Landed) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function tellLanded(landed: Landed) {
  listeners.forEach((listener) => listener(landed));
}
