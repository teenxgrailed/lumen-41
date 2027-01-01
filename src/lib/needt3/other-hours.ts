import { WEEK_ORDER, type WeekHours } from "@/lib/work-week";

const NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Mon–Fri 18:00–21:00", or "Mon, Wed 18:00–21:00"; "Off" with no days. */
export function describeWeek(week: WeekHours): string {
  const days = WEEK_ORDER.flatMap((day) => {
    const entry = week.find((e) => e.day === day);
    return entry?.on && entry.ranges.length
      ? [
          {
            day,
            hours: entry.ranges.map((r) => `${r.start}–${r.end}`).join(", "),
          },
        ]
      : [];
  });
  if (!days.length) return "Off";
  const runs: { first: number; last: number; hours: string; at: number }[] = [];
  for (const { day, hours } of days) {
    const at = WEEK_ORDER.indexOf(day);
    const run = runs.at(-1);
    if (run && run.hours === hours && at === run.at + 1) {
      run.last = day;
      run.at = at;
    } else runs.push({ first: day, last: day, hours, at });
  }
  return runs
    .map(
      (r) =>
        `${NAMES[r.first]}${r.first === r.last ? "" : `–${NAMES[r.last]}`} ${r.hours}`
    )
    .join(" · ");
}

interface Waiting {
  id: string;
  title: string;
  done: boolean;
  blockedBy: string | null;
}

/**
 * The tasks one can be planned after: open ones, never itself or one that
 * already waits on it (two tasks waiting on each other are never planned).
 */
export function afterChoices<T extends Waiting>(
  tasks: readonly T[],
  id: string
): T[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const leadsHere = (start: T) => {
    const seen = new Set<string>();
    for (let t: T | undefined = start; t && !seen.has(t.id); ) {
      if (t.id === id) return true;
      seen.add(t.id);
      t = t.blockedBy ? byId.get(t.blockedBy) : undefined;
    }
    return false;
  };
  return tasks.filter((t) => !t.done && !leadsHere(t));
}
