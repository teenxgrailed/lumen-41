/**
 * Home derivations ($P/HomeToday.jsx), pure so they are tested apart from the
 * screen. Every function takes `today` ("YYYY-MM-DD", the person's day) and,
 * where it matters, `nowHour` (decimal hour in their zone); nothing here
 * reads the clock.
 */
import { isAgentHubTask } from "@/lib/agent-hub-task";
import { taskMinutes } from "@/lib/needt3/day-set";
import {
  addDays,
  dayLabel,
  eventBlock,
  eventsInRange,
  hhmm,
  hourOf,
  weekday,
} from "@/lib/needt3/derive";
import type { V3Event, V3Task } from "@/lib/needt3/map";
import {
  hourOn,
  isOverdue,
  overdueTasks,
  taskDay,
  todayTasks,
} from "@/lib/needt3/task-day";
import {
  DEFAULT_TASK_VIEW,
  type TaskViewSettings,
  sortTasks,
} from "@/lib/needt3/task-view";

/** HomeToday.jsx HD_CAP: a section shows this many rows, then "Show all N". */
export const HOME_CAP = 25;
/** A small overflow (up to this many) is shown in full. */
export const HOME_CAP_SLACK = 5;
/** The schedule rail shows a window of this many rows around now. */
export const SCHEDULE_CAP = 24;

/**
 * Pro as Home reads it from the plan's kind: true = known paid (trial
 * included), false = known Free, null = not known yet (loading or failed).
 */
export const proFromPlan = (kind: string | null | undefined) =>
  kind == null ? null : kind !== "free";

export const PARTS = ["Morning", "Afternoon", "Evening"] as const;
export type DayPart = (typeof PARTS)[number];

/**
 * The day a task is placed on (`@/lib/needt3/task-day` `taskDay`, the one
 * rule): due before today → its due day; due today → today; scheduled today
 * or later → that day; else its due day or none.
 */
export function dayOf(
  t: Pick<V3Task, "dueDate" | "scheduledStart">,
  today: string
) {
  return taskDay(t, today);
}

/**
 * The hour a task sits at (decimal), or null when it has no place in a day.
 * With `day`, only a `scheduledStart` on that day gives an hour.
 */
export const hourAt = (t: Pick<V3Task, "scheduledStart">, day?: string) =>
  day != null ? hourOn(t, day) : hourOf(t.scheduledStart);

export function partOf(at: number | null): DayPart | null {
  return at == null
    ? null
    : at < 12
      ? "Morning"
      : at < 17
        ? "Afternoon"
        : "Evening";
}

/** "25 min", "2 h 30"; empty when there is no estimate. */
export function dur(min: number | null | undefined) {
  if (!min) return "";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60}` : ""}`;
}

/** "0 h", "45 min", "2 h 30". Used by the week numbers. */
export function hours(min: number) {
  if (!min) return "0 h";
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return (
    (h ? `${h} h` : "") + (m ? `${h ? " " : ""}${m}${h ? "" : " min"}` : "")
  );
}

export interface HomeSplit {
  /** Open overdue tasks (due before today), oldest first. */
  late: V3Task[];
  /** Everything that belongs to today (open and done), by hour. */
  day: V3Task[];
  /** Open tasks with no day and no fixed time. */
  inbox: V3Task[];
}

/** Sorts live tasks into the three groups Home draws. `noSlot` tasks stay out. */
export function splitHome(
  tasks: readonly V3Task[],
  today: string,
  view: Pick<TaskViewSettings, "sort"> = DEFAULT_TASK_VIEW
): HomeSplit {
  const live = tasks.filter((t) => !t.trashedAt && !t.noSlot);
  const late = overdueTasks(live, today);
  const day = todayTasks(live, today);
  const inbox = live.filter((t) => !t.done && !dayOf(t, today) && !t.isFixed);
  // Time is Home's own order (late oldest first, the day by hour); priority
  // and due day reorder every list, and the day's parts keep that order.
  if (view.sort === "time") return { late, day, inbox };
  return {
    late: sortTasks(late, view.sort),
    day: sortTasks(day, view.sort),
    inbox: sortTasks(inbox, view.sort),
  };
}

export interface DayStats {
  total: number;
  done: number;
  left: number;
  /** Minutes of work still open today (`taskMinutes`: the estimate, else 30 for a timed task). */
  mins: number;
}

export function dayStats(day: readonly V3Task[], today: string): DayStats {
  const open = day.filter((t) => !t.done);
  return {
    total: day.length,
    done: day.length - open.length,
    left: open.length,
    mins: open.reduce((s, t) => s + taskMinutes(t, today), 0),
  };
}

export type DayState = "open" | "empty" | "closed";

/**
 * Empty: nothing due today and nothing overdue still open. Closed: today held
 * tasks and none is open (a row still playing its exit keeps the day open).
 */
export function dayState(
  day: readonly V3Task[],
  lateOpen: number,
  leaving: ReadonlySet<string> = new Set()
): DayState {
  const left = day.filter((t) => !t.done).length;
  const playing = day.some((t) => leaving.has(t.id));
  if (day.length > 0 && left === 0 && !playing) return "closed";
  if (day.length === 0 && lateOpen === 0) return "empty";
  return "open";
}

/** Day sections: Morning / Afternoon / Evening / Anytime today, empty ones dropped. */
export function sectionsOf(
  day: readonly V3Task[],
  visible: (t: V3Task) => boolean,
  today?: string
): [string, V3Task[]][] {
  const h = (t: V3Task) => hourAt(t, today);
  const out: [string, V3Task[]][] = PARTS.map((p) => [
    p,
    day.filter((t) => partOf(h(t)) === p && visible(t)),
  ]);
  out.push(["Anytime today", day.filter((t) => h(t) == null && visible(t))]);
  return out.filter(([, list]) => list.length > 0);
}

/**
 * HOME V2: the day as ONE chronological list plus an "Anytime" row, instead
 * of Morning / Afternoon / Evening. Takes the part pairs (`sectionsOf` on the
 * desktop, `parts` on the phone) so both faces share the rule: every part but
 * "Anytime" joins the list in order, the untimed tasks stay apart.
 */
export function chronological<T>(pairs: readonly (readonly [string, T[]])[]): {
  timed: T[];
  anytime: T[];
} {
  const any = (name: string) => name.startsWith("Anytime");
  return {
    timed: pairs.filter(([n]) => !any(n)).flatMap(([, l]) => l),
    anytime: pairs.filter(([n]) => any(n)).flatMap(([, l]) => l),
  };
}

export interface NextUp {
  task: V3Task;
  /** The next timed open task after it, for the "fits before" line. */
  after: V3Task | null;
  /** Other overdue tasks behind it. */
  moreLate: number;
  canSkip: boolean;
}

/**
 * Next up: one task, so the next action never needs deciding. The earliest
 * thing still open — overdue first (oldest day, then hour), then today by
 * hour, untimed last. Skip only moves the pick.
 */
export function pickNextUp(
  lateOpen: readonly V3Task[],
  dayOpen: readonly V3Task[],
  skipped: readonly string[] = []
): NextUp | null {
  // an Agent Hub task (a bot's) is never the person's Next up
  const cands = [...lateOpen, ...dayOpen].filter((t) => !isAgentHubTask(t));
  if (!cands.length) return null;
  const fresh = cands.filter((t) => !skipped.includes(t.id));
  const task = (fresh.length ? fresh : cands)[0];
  const isLate = lateOpen.some((t) => t.id === task.id);
  const at = hourAt(task);
  const after = isLate
    ? null
    : (dayOpen.find((t) => {
        const h = hourAt(t);
        return h != null && at != null && h > at;
      }) ?? null);
  return {
    task,
    after,
    moreLate: isLate ? lateOpen.length - 1 : 0,
    canSkip: cands.length > 1,
  };
}

/** Skip: remember the pick; once only one is left, start over. */
export function skipNext(
  skipped: readonly string[],
  pick: NextUp,
  freshCount: number
) {
  return freshCount <= 1 ? [] : [...skipped, pick.task.id];
}

/** The line under the Next up title: why this one, in the prototype's words. */
export function nextUpNote(pick: NextUp, nowHour: number, today: string) {
  const t = pick.task;
  const at = hourAt(t, today);
  const d = dur(t.estimatedMinutes);
  if (isOverdue(t, today) && t.dueDate) {
    const since = t.dueDate;
    return `Overdue since ${dayLabel(since)} · the oldest thing still open, ${d || "no estimate"}${pick.moreLate ? ` · +${pick.moreLate} overdue` : ""}`;
  }
  if (at != null && at < nowHour) {
    return `Was planned for ${hhmm(at)} · still open, ${d || "no estimate"}`;
  }
  const start = Math.max(nowHour, at ?? nowHour);
  const end = start + (t.estimatedMinutes || 0) / 60;
  const afterAt = pick.after ? hourAt(pick.after, today) : null;
  // "Due today" only when it is; a task placed today and due later is "Today"
  const lead = t.dueDate === today ? "Due today" : "Today";
  if (afterAt != null && t.estimatedMinutes && end <= afterAt) {
    return `${lead} · ${d} fits before ${hhmm(afterAt)}`;
  }
  return `${lead}${t.estimatedMinutes ? ` · ${d} of work` : ""}`;
}

/* ---------- today's schedule ---------- */

export interface ScheduleItem {
  key: string;
  id: string | null;
  at: number;
  len: number;
  title: string;
  event: boolean;
  done: boolean;
  projectId: string | null;
}

/** Today's timed events and the tasks whose `scheduledStart` is today, by
 *  hour (events first at a tie). */
export function scheduleItems(
  tasks: readonly V3Task[],
  events: readonly V3Event[],
  today: string
): ScheduleItem[] {
  const evs = eventsInRange(events, today, addDays(today, 1))
    .map(eventBlock)
    .filter((b) => b.date === today && b.at != null)
    .map<ScheduleItem>((e) => ({
      key: `e${e.id}`,
      id: null,
      at: e.at as number,
      len: e.len || 30,
      title: e.title,
      event: true,
      done: false,
      projectId: null,
    }));
  const tks = tasks
    .filter((t) => hourAt(t, today) != null)
    .map<ScheduleItem>((t) => ({
      key: `t${t.id}`,
      id: t.id,
      at: hourAt(t, today) as number,
      len: t.estimatedMinutes || 30,
      title: t.title,
      event: false,
      done: t.done,
      projectId: t.projectId,
    }));
  return [...evs, ...tks].sort(
    (a, b) => a.at - b.at || (a.event === b.event ? 0 : a.event ? -1 : 1)
  );
}

/** Index of the first item after now, or -1 when the now line goes last. */
export const nowIndex = (items: readonly ScheduleItem[], nowHour: number) =>
  items.findIndex((x) => x.at > nowHour);

/** A packed day shows a window of rows around the now line, not all of them. */
export function scheduleWindow<T>(
  rows: readonly T[],
  nowAt: number,
  all: boolean
) {
  if (all || rows.length <= SCHEDULE_CAP + 4) return rows.slice();
  const from = Math.max(0, Math.min(nowAt - 6, rows.length - SCHEDULE_CAP));
  return rows.slice(from, from + SCHEDULE_CAP);
}

/** A capped section: how many rows to draw (HdCapped). */
export function cappedCount(total: number, expanded: boolean, cap = HOME_CAP) {
  const over = total > cap + HOME_CAP_SLACK;
  return { over, shown: over && !expanded ? cap : total };
}

/* ---------- week ahead ---------- */

export interface Capacity {
  /** Working minutes in a working day. */
  min: number;
  weekends: boolean;
  start: string;
  end: string;
}

const hm = (s: string) => {
  const [h, m] = String(s || "").split(":");
  return (+h || 0) + (+m || 0) / 60;
};

/**
 * Working time per day from Settings (`start`, `end`, `weekends`; default
 * 09:00–18:00, no weekends). //todo: the work schedule has no home in
 * `UserSettings` yet (01-data-map §14), so prefs are read when present.
 */
export function capacityFrom(
  prefs: Record<string, unknown> | undefined
): Capacity {
  const str = (v: unknown, d: string) =>
    typeof v === "string" && /^\d{1,2}:\d{2}$/.test(v) ? v : d;
  const start = str(prefs?.start, "09:00");
  const end = str(prefs?.end, "18:00");
  return {
    min: Math.round(Math.max(0, hm(end) - hm(start)) * 60),
    weekends: prefs?.weekends === true,
    start,
    end,
  };
}

export interface WeekDay {
  /** "YYYY-MM-DD" */
  date: string;
  /** Day of month. */
  d: number;
  short: string;
  title: string;
  sub: string;
  tasks: V3Task[];
  events: ReturnType<typeof eventBlock<V3Event>>[];
  planned: number;
  cap: number;
}

const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const LONG = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/** The seven days after today, with what each holds against its capacity. */
export function weekAhead(
  tasks: readonly V3Task[],
  events: readonly V3Event[],
  today: string,
  cap: Capacity
): WeekDay[] {
  const live = tasks.filter((t) => !t.trashedAt && !t.noSlot);
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i + 1);
    const dow = weekday(date);
    const list = live
      .filter((t) => dayOf(t, today) === date)
      .sort((x, y) => (hourAt(x, date) ?? 99) - (hourAt(y, date) ?? 99));
    const evs = eventsInRange(events, date, addDays(date, 1))
      .map(eventBlock)
      .filter((b) => b.date === date && b.at != null)
      .sort((a, b) => (a.at as number) - (b.at as number));
    const planned =
      list
        .filter((t) => !t.done)
        .reduce((s, t) => s + (t.estimatedMinutes || 0), 0) +
      evs.reduce((s, e) => s + (e.len || 0), 0);
    const weekend = dow === 0 || dow === 6;
    const label = dayLabel(date) ?? date;
    return {
      date,
      d: +date.slice(8, 10),
      short: SHORT[dow],
      title: `${i === 0 ? "Tomorrow" : LONG[dow]}, ${label}`,
      sub: LONG[dow],
      tasks: list,
      events: evs,
      planned,
      cap: weekend && !cap.weekends ? 0 : cap.min,
    };
  });
}

/** From this hour an empty Home looks at tomorrow. */
export const EVENING_HOUR = 18;

/**
 * Tomorrow's first open task, for an evening with nothing open today: the
 * earliest timed one, else the first without a time.
 */
export function tomorrowFirst(
  tasks: readonly V3Task[],
  today: string
): { title: string; when: string; at: string | null } | null {
  const date = addDays(today, 1);
  const task = tasks
    .filter(
      (t) => !t.done && !t.trashedAt && !t.noSlot && dayOf(t, today) === date
    )
    .sort((x, y) => (hourAt(x, date) ?? 99) - (hourAt(y, date) ?? 99))[0];
  if (!task) return null;
  const at = hourAt(task, date);
  return {
    title: task.title,
    when: at == null ? "Tomorrow" : `Tomorrow · ${hhmm(at)}`,
    at: at == null ? null : hhmm(at),
  };
}

export interface WeekTotals {
  tasks: number;
  done: number;
  planned: number;
  cap: number;
}

export function weekTotals(days: readonly WeekDay[]): WeekTotals {
  const tasks = days.reduce((s, d) => s + d.tasks.length, 0);
  const done = days.reduce(
    (s, d) => s + d.tasks.filter((t) => t.done).length,
    0
  );
  return {
    tasks,
    done,
    planned: days.reduce((s, d) => s + d.planned, 0),
    cap: days.reduce((s, d) => s + d.cap, 0),
  };
}

/** How far back the Streak card looks (days). */
export const STREAK_LOOKBACK = 180;

/** Days with nothing due that the streak steps over before it ends. */
export const STREAK_QUIET_DAYS = 7;

export interface DayStreak {
  /** Closed days in a row up to yesterday, plus today once it is closed. */
  n: number;
  todayClosed: boolean;
}

/**
 * The Streak card ("n days closed", HomeToday.jsx HdStreakCard). A day counts
 * as closed when everything due that day was closed; a day with nothing due
 * neither adds nor breaks (up to a week of them), and today is still open so it cannot break it, it
 * only joins once nothing due today is left. Derived from the tasks, never
 * stored (01-data-map §6 would write ClosedDay rows from a worker later).
 */
export function dayStreak(
  tasks: readonly Pick<V3Task, "dueDate" | "done">[],
  today: string
): DayStreak {
  const byDay = new Map<string, boolean>();
  for (const t of tasks) {
    if (!t.dueDate) continue;
    byDay.set(t.dueDate, (byDay.get(t.dueDate) ?? true) && t.done);
  }
  let n = 0;
  let quiet = 0;
  for (let i = 1; i <= STREAK_LOOKBACK; i++) {
    const closed = byDay.get(addDays(today, -i));
    if (closed === undefined) {
      // a long stretch with nothing due is a stop, not a pause
      if (++quiet > STREAK_QUIET_DAYS) break;
      continue;
    }
    quiet = 0;
    if (!closed) break;
    n++;
  }
  const todayClosed = byDay.get(today) === true;
  return { n: n + (todayClosed ? 1 : 0), todayClosed };
}
