import { addDaysToKey } from "@/services/day-focus/rules";

/**
 * Soft preference for the day's planned focus projects (openspec
 * add-day-focus-project). Pure: the map is loaded once per run by
 * `loadPlannedFocusHorizon` (empty when the `day_focus` flag is off), and a
 * deadline always beats it. It only ever changes rank or day; it never blocks.
 */

/** Local date key (yyyy-MM-dd) to the day's ordered planned project ids. */
export type DayFocusMap = ReadonlyMap<string, readonly string[]>;

/** Weight of the `dayFocus` factor in `SlotScorer`. */
export const DAY_FOCUS_WEIGHT = 1.5;

/** A deadline this many local days away or closer is never nudged by focus. */
export const DAY_FOCUS_DEADLINE_GUARD_DAYS = 2;

/** How many days later than its first-fit day a task may lean toward focus. */
export const DAY_FOCUS_LEAN_DAYS = 7;

/** A task's relevant fields for the guard. */
export interface FocusGuardTask {
  /** Local date key of the deadline's last day, when the task has one. */
  deadlineKey: string | null;
  hardDeadline?: boolean;
}

/**
 * True when focus must stay out of the way on this day: a hard deadline, an
 * overdue task, or a deadline on or within two local days after the day.
 */
export function focusGuarded(task: FocusGuardTask, dayKey: string): boolean {
  if (!task.deadlineKey) return false;
  if (task.hardDeadline) return true;
  return (
    task.deadlineKey <= addDaysToKey(dayKey, DAY_FOCUS_DEADLINE_GUARD_DAYS)
  );
}

/**
 * The `dayFocus` factor of one (day, task) pair: 1.0 main project, 0.9 second,
 * 0.8 third, 0.2 another project on a day with focus, 0.5 (neutral) with no
 * focus that day, no project, or a guarded deadline.
 */
export function dayFocusFactor(input: {
  map: DayFocusMap;
  dayKey: string;
  projectId: string | null | undefined;
  task: FocusGuardTask;
}): number {
  const focus = input.map.get(input.dayKey);
  if (!focus?.length || !input.projectId) return 0.5;
  if (focusGuarded(input.task, input.dayKey)) return 0.5;
  const rank = focus.indexOf(input.projectId);
  if (rank === -1) return 0.2;
  return [1.0, 0.9, 0.8][rank] ?? 0.8;
}

/**
 * The later day a task should lean toward, or null to keep its first-fit day.
 * It leans only when its own day has planned focus that leaves its project out
 * and a day within `DAY_FOCUS_LEAN_DAYS` after it has the project planned;
 * `fits(dayKey)` says whether a slot really exists on that day. Guarded
 * deadlines never lean.
 */
export function focusLeanDay(input: {
  map: DayFocusMap;
  firstFitDayKey: string;
  projectId: string | null | undefined;
  task: FocusGuardTask;
  fits(dayKey: string): boolean;
}): string | null {
  const { map, firstFitDayKey: today, projectId } = input;
  if (!projectId || map.size === 0) return null;
  const own = map.get(today);
  if (!own?.length || own.includes(projectId)) return null;
  if (focusGuarded(input.task, today)) return null;
  for (let i = 1; i <= DAY_FOCUS_LEAN_DAYS; i += 1) {
    const key = addDaysToKey(today, i);
    if (!map.get(key)?.includes(projectId)) continue;
    if (focusGuarded(input.task, key)) return null;
    if (input.fits(key)) return key;
  }
  return null;
}
