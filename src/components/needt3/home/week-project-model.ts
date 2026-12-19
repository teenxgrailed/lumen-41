/**
 * WEEK BY PROJECT, the pure part (openspec add-day-focus-project, widget).
 * Which marks a day shows, how they are labelled, which tasks the selected day
 * lists and what the summary line says. No React, no clock: every function
 * takes `today` and its data, so each rule is tested on its own.
 */
import {
  DAY_FOCUS_MAX_PROJECTS,
  type FocusDay,
  type FocusProject,
  type FocusProposal,
  isoWeekday,
} from "@/lib/needt3/day-focus";
import { addDays, daysBetween, weekday } from "@/lib/needt3/derive";
import type { V3Event, V3Task } from "@/lib/needt3/map";
import { taskDay } from "@/lib/needt3/task-day";

/** What a mark says about its project on that day. */
export type MarkKind = "worked" | "planned" | "unconfirmed" | "suggest";

export interface Mark {
  project: FocusProject;
  kind: MarkKind;
  /** suggest: who proposed it. */
  by?: string | null;
}

export type DayRel = "past" | "today" | "future";

export const relOf = (date: string, today: string): DayRel =>
  date < today ? "past" : date === today ? "today" : "future";

/**
 * The marks of a day, in the order they are drawn.
 * - past: what was worked on; none worked but planned, the planned ones as
 *   `unconfirmed` (never shown as if they had been worked);
 * - today: worked first, then planned ones not already worked;
 * - future: planned only (a worked row set early is not shown until the day
 *   starts);
 * - no decided mark at all: the first open proposal, as `suggest`.
 * A project the person can no longer see (`available` given and the id absent)
 * is left out.
 */
export function dayMarks(
  day: FocusDay,
  today: string,
  available?: ReadonlySet<string> | null
): Mark[] {
  const rel = relOf(day.date, today);
  const ok = (p: FocusProject) => !available || available.has(p.id);
  const worked = day.worked.filter(ok);
  const planned = day.planned.map((x) => x.project).filter(ok);
  let out: Mark[] = [];
  if (rel === "past") {
    out = worked.length
      ? worked.map((p) => ({ project: p, kind: "worked" as const }))
      : planned.map((p) => ({ project: p, kind: "unconfirmed" as const }));
  } else if (rel === "today") {
    const seen = new Set(worked.map((p) => p.id));
    out = [
      ...worked.map((p) => ({ project: p, kind: "worked" as const })),
      ...planned
        .filter((p) => !seen.has(p.id))
        .map((p) => ({ project: p, kind: "planned" as const })),
    ];
  } else {
    out = planned.map((p) => ({ project: p, kind: "planned" as const }));
  }
  if (!out.length && rel !== "past") {
    const first = day.proposed.find((x) => ok(x.project));
    if (first)
      out = [{ project: first.project, kind: "suggest", by: first.by }];
  }
  return out;
}

/**
 * The discs a cell draws: up to `cap` of them, and when there are more the
 * last slot becomes "+N" (week cap 3: two covers and "+N"; month cap 2: a
 * cover and "+N").
 */
export function clusterOf(
  marks: readonly Mark[],
  cap: number
): { shown: Mark[]; more: number } {
  if (marks.length <= cap) return { shown: [...marks], more: 0 };
  return {
    shown: marks.slice(0, cap - 1),
    more: marks.length - (cap - 1),
  };
}

/** The desktop label under a cell: "Needt", "Needt +1", "Suggested", "Open". */
export function cellName(marks: readonly Mark[]): {
  text: string;
  none: boolean;
} {
  if (!marks.length) return { text: "Open", none: true };
  if (marks[0].kind === "suggest") return { text: "Suggested", none: true };
  if (marks.length > DAY_FOCUS_MAX_PROJECTS)
    return { text: `${marks.length} projects`, none: false };
  const extra = marks.length > 1 ? ` +${marks.length - 1}` : "";
  return { text: `${marks[0].project.name}${extra}`, none: false };
}

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const SHORT_MONTHS = MONTHS.map((m) => m.slice(0, 3));

export const weekdayName = (date: string) => WEEKDAYS[weekday(date)];
export const weekdayShort = (date: string) => weekdayName(date).slice(0, 3);
export const monthName = (month: number) => MONTHS[month - 1];
export const dayNumber = (date: string) => Number(date.slice(8, 10));
/** "17 Dec" */
export const shortDate = (date: string) =>
  `${dayNumber(date)} ${SHORT_MONTHS[Number(date.slice(5, 7)) - 1]}`;

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** "Today", or "Thu 17". */
export const dayLabel = (date: string, today: string) =>
  date === today ? "Today" : `${weekdayShort(date)} ${dayNumber(date)}`;

/**
 * "Today · 1 event and 3 tasks", "Thu 17 · 2 events and 4 tasks",
 * "Sun 20 · No events and no tasks".
 */
export function summaryLine(
  date: string,
  today: string,
  events: number,
  tasks: number
): string {
  const body =
    !events && !tasks
      ? "No events and no tasks"
      : `${plural(events, "event")} and ${plural(tasks, "task")}`;
  return `${dayLabel(date, today)} · ${body}`;
}

/** The accessible name of a cell: weekday, date, projects (or no focus), tasks. */
export function cellAria(
  day: FocusDay,
  marks: readonly Mark[],
  today: string
): string {
  const parts: string[] = [];
  const by = (k: MarkKind) =>
    marks.filter((m) => m.kind === k).map((m) => m.project.name);
  if (by("worked").length) parts.push(`worked on ${by("worked").join(", ")}`);
  if (by("planned").length) parts.push(`planned ${by("planned").join(", ")}`);
  if (by("unconfirmed").length)
    parts.push(`planned, not confirmed: ${by("unconfirmed").join(", ")}`);
  if (by("suggest").length) parts.push(`suggested ${by("suggest").join(", ")}`);
  if (!parts.length) parts.push("no focus");
  const tasks = day.counts ? `; ${plural(day.counts.tasks, "task")}` : "";
  const when = day.date === today ? ", today" : "";
  return `${weekdayName(day.date)} ${dayNumber(day.date)} ${MONTHS[Number(day.date.slice(5, 7)) - 1]}${when}: ${parts.join("; ")}${tasks}`;
}

/* ---------- weeks and months ---------- */

/** The first day of the week that holds `date`. */
export function weekStartOf(
  date: string,
  start: "monday" | "sunday" = "monday"
): string {
  const back = start === "sunday" ? weekday(date) : (weekday(date) + 6) % 7;
  return addDays(date, -back);
}

export const weekDates = (first: string) =>
  Array.from({ length: 7 }, (_, i) => addDays(first, i));

/** "14–20 Dec" or "28 Dec – 3 Jan". */
export function weekRange(first: string): string {
  const last = addDays(first, 6);
  const sameMonth = first.slice(0, 7) === last.slice(0, 7);
  return sameMonth
    ? `${dayNumber(first)}–${dayNumber(last)} ${SHORT_MONTHS[Number(last.slice(5, 7)) - 1]}`
    : `${shortDate(first)} – ${shortDate(last)}`;
}

/** "December 2026" */
export const monthTitle = (date: string) =>
  `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;

/** The first of the month `by` months from the one holding `date`. */
export function shiftMonth(date: string, by: number): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7)) - 1 + by;
  const year = y + Math.floor(m / 12);
  const month = ((m % 12) + 12) % 12;
  return `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

export interface MonthCell {
  date: string;
  /** Outside the month shown (the grey days of the first and last row). */
  other: boolean;
}

/** The month grid holding `date`: whole weeks, 5 or 6 rows. */
export function monthGrid(
  date: string,
  start: "monday" | "sunday" = "monday"
): MonthCell[][] {
  const first = `${date.slice(0, 7)}-01`;
  const gridStart = weekStartOf(first, start);
  const month = date.slice(0, 7);
  const rows: MonthCell[][] = [];
  for (let r = 0; r < 6; r++) {
    const row = weekDates(addDays(gridStart, r * 7)).map((d) => ({
      date: d,
      other: d.slice(0, 7) !== month,
    }));
    if (r >= 4 && row.every((c) => c.other)) break;
    rows.push(row);
  }
  return rows;
}

/** The fetch range of what is on screen. */
export function visibleRange(
  expanded: boolean,
  anchor: string,
  start: "monday" | "sunday"
): { from: string; to: string } {
  if (!expanded) {
    const first = weekStartOf(anchor, start);
    return { from: first, to: addDays(first, 6) };
  }
  const grid = monthGrid(anchor, start);
  return { from: grid[0][0].date, to: grid[grid.length - 1][6].date };
}

/** An empty day for a date the answer does not cover (loading, error). */
export const emptyDay = (date: string): FocusDay => ({
  date,
  planned: [],
  worked: [],
  proposed: [],
});

/* ---------- the selected day ---------- */

export interface ProjectRow {
  project: FocusProject;
  kind: "worked" | "planned";
  /** "3 tasks done", "2 tasks", "Not worked on". */
  meta: string;
  /** Where a planned row comes from; shown in the panel only. */
  source?: "manual" | "rotation";
}

const doneOn = (t: V3Task, date: string) =>
  t.done && (t.completedAt ?? "").slice(0, 10) === date;

/**
 * The tasks of a day: open ones placed on it (due or scheduled, the one rule
 * `taskDay`) for today and later, plus, for today and a past day, the ones
 * completed on it. Tasks of the day's main project first, then its other
 * focus projects, then the rest; within a group the order given.
 */
export function dayTasks(
  tasks: readonly V3Task[],
  date: string,
  today: string,
  focusIds: readonly string[]
): V3Task[] {
  const rel = relOf(date, today);
  const list = tasks.filter((t) => {
    if (t.trashedAt) return false;
    if (rel !== "future" && doneOn(t, date)) return true;
    return (
      rel !== "past" &&
      !t.done &&
      !t.noSlot &&
      taskDay(t, today) === date &&
      // overdue tasks are Home's own row, not a day of this strip
      (date !== today || !t.dueDate || t.dueDate >= today)
    );
  });
  const rank = (t: V3Task) => {
    const i = t.projectId ? focusIds.indexOf(t.projectId) : -1;
    return i < 0 ? focusIds.length : i;
  };
  return list
    .map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i)
    .map((x) => x.t);
}

/** Calendar events that start on `date`. */
export const eventsOn = (events: readonly V3Event[], date: string) =>
  events.filter((e) => e.startAt.slice(0, 10) === date);

/**
 * The "Worked on" and "Planned" rows of a day for the panel.
 * Past: worked rows ("N tasks done"), planned rows that were not worked on
 * say "Not worked on". Today: both, planned ones as "N tasks". Future:
 * planned only.
 */
export function projectRows(
  day: FocusDay,
  tasks: readonly V3Task[],
  today: string
): { worked: ProjectRow[]; planned: ProjectRow[] } {
  const rel = relOf(day.date, today);
  const doneCount = (id: string) =>
    tasks.filter((t) => t.projectId === id && doneOn(t, day.date)).length;
  const openCount = (id: string) =>
    tasks.filter(
      (t) =>
        t.projectId === id &&
        !t.done &&
        !t.noSlot &&
        !t.trashedAt &&
        taskDay(t, today) === day.date
    ).length;
  const workedIds = new Set(day.worked.map((p) => p.id));
  const worked: ProjectRow[] =
    rel === "future"
      ? []
      : day.worked.map((project) => ({
          project,
          kind: "worked",
          meta: `${plural(doneCount(project.id), "task")} done`,
        }));
  const planned: ProjectRow[] = day.planned
    .filter((x) => rel !== "today" || !workedIds.has(x.project.id))
    .map((x) => ({
      project: x.project,
      kind: "planned" as const,
      source: x.source,
      meta:
        rel === "past"
          ? workedIds.has(x.project.id)
            ? ""
            : "Not worked on"
          : plural(openCount(x.project.id), "task"),
    }))
    .filter((r) => r.meta !== "" || rel !== "past");
  return { worked, planned };
}

/** What the panel's action reads. */
export function panelAction(
  day: FocusDay,
  today: string
): "Edit" | "Set focus" {
  const rel = relOf(day.date, today);
  const has =
    day.planned.length > 0 || (rel !== "future" && !!day.worked.length);
  return has ? "Edit" : "Set focus";
}

/** Past day with planned projects and nothing marked worked. */
export const needsConfirm = (day: FocusDay, today: string) =>
  relOf(day.date, today) === "past" &&
  !day.worked.length &&
  day.planned.length > 0;

/** "Suggested by Claude". */
export const suggestedBy = (p: FocusProposal) =>
  p.by ? `Suggested by ${titleCase(p.by)}` : "Suggested by an agent";

function titleCase(s: string) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/* ---------- picking ---------- */

/** Toggle a project in an ordered draft; a fourth is refused (`ok: false`). */
export function toggleDraft(
  draft: readonly string[],
  id: string
): { ids: string[]; ok: boolean } {
  if (draft.includes(id))
    return { ids: draft.filter((x) => x !== id), ok: true };
  if (draft.length >= DAY_FOCUS_MAX_PROJECTS)
    return { ids: [...draft], ok: false };
  return { ids: [...draft, id], ok: true };
}

/** Move one id a step (-1 earlier, +1 later) in an ordered draft. */
export function moveDraft(
  draft: readonly string[],
  id: string,
  by: -1 | 1
): string[] {
  const i = draft.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= draft.length) return [...draft];
  const next = [...draft];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** The weekday of a date as the rotation key: "1" Monday ... "7" Sunday. */
export const rotationKey = (date: string) => String(isoWeekday(date));

/** Days between two dates, for tests and nav. */
export const dayDistance = daysBetween;
