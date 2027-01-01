/**
 * The phone Calendar's rules (mobile-v2-plates.jsx `V2pCalendar`, `V2pWeek`,
 * `V2pMonth`), pure. What a day holds comes from the desktop calendar's own
 * `calendarItems` (tasks and events in one list, read-only flags and all);
 * what is here is how the phone reads one day of it: the plate, what is
 * coming, what is over, the overlap marks, the month grid. Nothing reads the
 * clock: `today` and `nowHour` are arguments.
 */
import { type DaySummary, daySummary } from "@/lib/needt3/day-set";
import { addDays, cvDur, dayLabel, daysBetween } from "@/lib/needt3/derive";
import { isOverdue, overdueWithHour, standsOff } from "@/lib/needt3/task-day";

import type { CalItem, CalTimed } from "../../calendar/blocks";
import { c2Time, calDay, weekStart } from "../../calendar/layout";
import type { ScreenQuery } from "../../states/status";
import type { EventFacts } from "../overlays/store";

export type CalView = "schedule" | "month";

export const LONG_MONTHS = [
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
] as const;

const pad = (n: number) => String(n).padStart(2, "0");
const dim = (day: string) => {
  const y = +day.slice(0, 4);
  const m = +day.slice(5, 7);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`;
  return daysBetween(`${y}-${pad(m)}-01`, next);
};

/* ---------- the day ---------- */

/** A dot per planned item in the strip (0–3), as `v2pDayLoad` sizes the month's. */
export function dayLoad(n: number) {
  return n <= 0 ? 0 : n <= 1 ? 1 : n <= 3 ? 2 : n <= 5 ? 3 : 4;
}

/**
 * Timed items of one day that collide with a calendar event: id → titles of
 * the others. Two tasks overlapping each other are not marked — the scheduler
 * spreads them; only a clash that involves an event is the person's call
 * (owner, 2026-10-09).
 */
export function dayOverlaps(timed: readonly CalTimed[]): {
  clash: Record<string, string[]>;
  pairs: number;
} {
  const clash: Record<string, string[]> = {};
  let pairs = 0;
  timed.forEach((a, i) => {
    timed.forEach((b, j) => {
      if (i === j || !(a.event || b.event)) return;
      if (!(a.at < b.at + b.len / 60 && b.at < a.at + a.len / 60)) return;
      (clash[a.id] ??= []).push(b.title);
      if (i < j) pairs++;
    });
  });
  return { clash, pairs };
}

export interface DayPlan {
  isToday: boolean;
  isPast: boolean;
  timed: CalTimed[];
  allDay: CalItem[];
  clash: Record<string, string[]>;
  pairs: number;
  /** What is on now (today). */
  nowB: CalTimed | null;
  /** The card at the top: now, else next; a day ahead, its first item. */
  plate: CalTimed | null;
  /** On the plate: "until 15:00" / "in 40 min". */
  plateLine: string;
  /** Timeline rows that have not ended, the Next card's meeting included; not the one on now. */
  coming: CalTimed[];
  /** Today's rows that have ended. */
  earlier: CalTimed[];
  /** Where the now line goes among `coming`; -1 = after them (today only). */
  nowAt: number;
  /** Minutes booked in timed items. */
  booked: number;
}

/** One day of the calendar, read the way the phone draws it. */
export function dayPlan(
  timedAll: readonly CalTimed[],
  looseAll: readonly CalItem[],
  day: string,
  today: string,
  nowHour: number
): DayPlan {
  const isToday = day === today;
  const isPast = day < today;
  const timed = timedAll
    .filter((b) => b.date === day)
    .sort((a, b) => a.at - b.at);
  const allDay = looseAll.filter((b) => b.date === day);
  const { clash, pairs } = dayOverlaps(timed);
  const end = (b: CalTimed) => b.at + b.len / 60;
  const ended = (b: CalTimed) => isToday && end(b) <= nowHour;
  const nowB = isToday
    ? (timed.find((b) => b.at <= nowHour && end(b) > nowHour) ?? null)
    : null;
  const nextB = isToday ? (timed.find((b) => b.at > nowHour) ?? null) : null;
  const plate = isToday ? (nowB ?? nextB) : !isPast ? (timed[0] ?? null) : null;
  // A meeting shown in the Next / First up card also stays in the timeline at
  // its time; only what is on NOW (the Now card) is left out of it.
  const coming = timed.filter((b) => !ended(b) && b !== nowB);
  const earlier = timed.filter(ended);
  let plateLine = "";
  if (plate && plate === nowB) plateLine = `until ${c2Time(end(plate))}`;
  else if (plate && isToday) {
    const min = Math.round((plate.at - nowHour) * 60);
    plateLine =
      min <= 0 ? "now" : `in ${min >= 60 ? cvDur(min) : `${min} min`}`;
  }
  return {
    isToday,
    isPast,
    timed,
    allDay,
    clash,
    pairs,
    nowB,
    plate,
    plateLine,
    coming,
    earlier,
    nowAt: isToday ? coming.findIndex((b) => b.at > nowHour) : -1,
    booked: timed.reduce((s, b) => s + b.len, 0),
  };
}

/** A gap between two blocks of one day that is long enough to use. */
export interface FreeWindow {
  /** Decimal hours; for today, never before now. */
  from: number;
  to: number;
  /** Minutes. */
  len: number;
  /** The block the gap runs up to: the row the window is drawn above. */
  before: string;
}

/** The shortest gap worth offering, minutes. */
export const FREE_MIN = 30;

/**
 * The free gaps BETWEEN the day's blocks (not before the first or after the
 * last): where one block ends and the next begins, with overlapping and
 * nested blocks merged first. Today's gaps start no earlier than now, rounded
 * up to a quarter hour; a day already over has none.
 */
export function freeWindows(
  timed: readonly CalTimed[],
  isToday: boolean,
  isPast: boolean,
  nowHour: number,
  min = FREE_MIN
): FreeWindow[] {
  if (isPast || timed.length < 2) return [];
  const sorted = [...timed].sort((a, b) => a.at - b.at);
  const out: FreeWindow[] = [];
  let reach = sorted[0].at + sorted[0].len / 60;
  for (const b of sorted.slice(1)) {
    if (b.at > reach) {
      const from = Math.ceil(Math.max(reach, isToday ? nowHour : 0) * 4) / 4;
      const len = Math.round((b.at - from) * 60);
      if (len >= min) out.push({ from, to: b.at, len, before: b.id });
    }
    reach = Math.max(reach, b.at + b.len / 60);
  }
  return out;
}

/** The progress of what is on now, 0–1. */
export function nowProgress(b: Pick<CalTimed, "at" | "len">, nowHour: number) {
  return Math.min(1, Math.max(0, (nowHour - b.at) / (b.len / 60)));
}

/** "09:00–10:30". */
export const rangeLabel = (b: Pick<CalTimed, "at" | "len">) =>
  `${c2Time(b.at)}–${c2Time(b.at + b.len / 60)}`;

/** The card's third line and the Calendar fact: the calendar's name, or the project. */
export function itemLabel(b: CalItem) {
  if (b.event) {
    const e = b.entry;
    return "calendarName" in e && e.calendarName ? e.calendarName : "Calendar";
  }
  return b.project || "Task";
}

/**
 * The day's tasks as this calendar draws them, counted: open ones on the day
 * of their hour, whatever day they were due, and the day's own without an hour.
 * An overdue one counts when Needt gave it an hour, as `calendarItems` draws it.
 */
export function standingOn<T extends Parameters<typeof daySummary>[0][number]>(
  tasks: readonly T[],
  day: string,
  today: string,
  picks?: ReadonlySet<string>
): DaySummary<T> {
  const here = tasks.filter((t) => t.done || !standsOff(t, day));
  const byHour = here.filter(
    (t) =>
      !t.done &&
      t.scheduledStart &&
      (!isOverdue(t, today) || overdueWithHour(t, today))
  );
  return daySummary(
    here,
    day,
    new Set([...(picks ?? []), ...byHour.map((t) => t.id)])
  );
}

/**
 * The day heading's second line: "3 planned · 2 h booked · 2 events · 1
 * overlap". "Planned" and "booked" are the day's TASKS from the one day set
 * (`daySummary`: Home's count and minutes, done included, the 30 min rule);
 * events are counted apart, so a meeting never makes the tasks look like more.
 * `tasks` is null while the day plan has not answered: only the events show.
 * With Hide done on, `hiddenDone` is how many done tasks it took off the grid
 * for this day.
 */
export function dayMeta(
  p: Pick<DayPlan, "timed" | "allDay">,
  tasks: Pick<DaySummary, "total" | "minutes"> | null,
  hiddenDone = 0
) {
  const events = [...p.timed, ...p.allDay].filter((b) => b.event).length;
  const n = tasks?.total ?? 0;
  const parts = [
    n ? `${n} planned` : "",
    n && tasks?.minutes ? `${cvDur(tasks.minutes)} booked` : "",
    events ? `${events} ${events === 1 ? "event" : "events"}` : "",
    hiddenDone ? `${hiddenDone} done hidden` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : tasks ? "Nothing planned" : "";
}

/** What the event sheet shows for a tapped item (PkEventSheet's `facts`). */
export function eventFacts(
  b: CalItem,
  clash: Record<string, string[]>
): {
  title: string;
  meta: string;
  facts: [string, string][];
  eventId?: string;
  edit: NonNullable<EventFacts["edit"]>;
} {
  const d = calDay(b.date);
  const timed = b.at != null;
  const facts: [string, string][] = [
    [
      "Time",
      timed ? rangeLabel({ at: b.at as number, len: b.len }) : "All day",
    ],
  ];
  if (timed) facts.push(["Length", cvDur(b.len)]);
  facts.push(["Calendar", itemLabel(b)]);
  if (clash[b.id]) facts.push(["Overlaps", clash[b.id].join(", ")]);
  return {
    title: b.title,
    meta: `${d.long} ${d.n} ${d.mo}`,
    facts,
    ...(b.own ? { eventId: b.id } : {}),
    edit: {
      at: b.at,
      minutes: b.len,
      location: b.location ?? "",
      recurring: !!b.recurring,
      readOnly: !b.own && !b.writable,
      openUrl:
        b.source === "google"
          ? `https://calendar.google.com/calendar/r/day/${b.date.replaceAll("-", "/")}`
          : null,
    },
  };
}

/* ---------- the week strip ---------- */

/** M T W T F S S, from the week's first day. */
export function weekLetters(startDay: string) {
  const l = ["S", "M", "T", "W", "T", "F", "S"];
  const from = startDay === "sunday" ? 0 : 1;
  return Array.from({ length: 7 }, (_, i) => l[(from + i) % 7]);
}

/** The seven days of the week that holds `day`. */
export function weekOf(day: string, startDay: string) {
  const from = weekStart(day, startDay);
  return Array.from({ length: 7 }, (_, i) => calDay(addDays(from, i)));
}

/** "31 Aug – 6 Sep". */
export function weekRange(days: readonly { n: number; mo: string }[]) {
  const a = days[0];
  const b = days[days.length - 1];
  return a && b ? `${a.n} ${a.mo} – ${b.n} ${b.mo}` : "";
}

/* ---------- the month ---------- */

export interface MonthCell {
  date: string;
  n: number;
  /** "4 Sep". */
  label: string;
  /** A day of the month before or after, drawn quiet. */
  other: boolean;
}

/** The month grid that holds `day`: whole weeks from the first, adjacent days marked. */
export function monthGrid(day: string, startDay: string) {
  const first = `${day.slice(0, 7)}-01`;
  const from = weekStart(first, startDay);
  const offset = daysBetween(from, first);
  const rows = Math.ceil((offset + dim(day)) / 7);
  const cells: MonthCell[] = Array.from({ length: rows * 7 }, (_, i) => {
    const date = addDays(from, i);
    return {
      date,
      n: +date.slice(8, 10),
      label: dayLabel(date) ?? "",
      other: date.slice(0, 7) !== day.slice(0, 7),
    };
  });
  return {
    month: LONG_MONTHS[+day.slice(5, 7) - 1],
    year: day.slice(0, 4),
    cells,
  };
}

/** The same day-of-month `k` months on, kept inside a shorter month. */
export function stepMonth(day: string, k: number) {
  const y = +day.slice(0, 4);
  const m = +day.slice(5, 7) - 1 + k;
  const ny = y + Math.floor(m / 12);
  const nm = ((m % 12) + 12) % 12;
  const first = `${ny}-${pad(nm + 1)}-01`;
  return `${first.slice(0, 8)}${pad(Math.min(+day.slice(8, 10), dim(first)))}`;
}

/**
 * The days the events query covers for the view: the month grid that holds
 * `day`, always six weeks, so paging weeks inside a month does not refetch.
 * `to` is exclusive.
 */
export function visibleRange(day: string, startDay: string) {
  const from = weekStart(`${day.slice(0, 7)}-01`, startDay);
  return { from, to: addDays(from, 42) };
}

/** Sideways swipe: -1 / 1 for a clear horizontal swipe of 50 px or more, else 0. */
export function swipeStep(dx: number, dy: number) {
  return Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5
    ? dx < 0
      ? 1
      : -1
    : 0;
}

/* ---------- loading ---------- */

type Q = Pick<
  ScreenQuery,
  "status" | "fetchStatus" | "data" | "error" | "refetch"
>;

/** Two queries as one for the state layer: error beats pending, paused beats the rest. */
export function combineQueries(a: Q, b: Q): ScreenQuery {
  return {
    status:
      a.status === "error" || b.status === "error"
        ? "error"
        : a.status === "pending" || b.status === "pending"
          ? "pending"
          : "success",
    fetchStatus:
      a.fetchStatus === "paused" || b.fetchStatus === "paused"
        ? "paused"
        : a.fetchStatus,
    data: a.data !== undefined && b.data !== undefined ? true : undefined,
    error: a.error ?? b.error,
    refetch: () => {
      void a.refetch();
      void b.refetch();
    },
  };
}
