/* Tasks and events → what the calendar draws ($P/calendar2.jsx 654–671).
 *
 * Pure. A placed task becomes a timed block on the day of its
 * `scheduledStart`; a task due on a day without an hour (or marked "no slot")
 * and an all-day event become the Agenda's all-day rows. Trashed tasks live
 * on Trash only. An overdue one is in Home's overdue list, and here as well
 * when Needt gave it an hour from today on: that hour is taken, and looked free
 * without it. Hide done takes closed
 * tasks out (events are never hidden). A task closed on an earlier day than its
 * slot is a done row of the day it was closed, not a block at the stale slot.
 */
import { taskMinutes } from "@/lib/needt3/day-set";
import {
  type ProjectLike,
  addDays,
  hourOf,
  minutesBetween,
  project,
} from "@/lib/needt3/derive";
import type { V3Event, V3Task } from "@/lib/needt3/map";
import { isOverdue, overdueWithHour } from "@/lib/needt3/task-day";

import type { TaskEntry } from "../task/view";
import type { CalBlock } from "./layout";

/** A block plus what `<Task>` needs to draw it. */
export type CalItem = CalBlock & {
  entry: TaskEntry;
  /** An event's place and the kind of calendar it comes from. */
  location?: string | null;
  source?: V3Event["source"];
};
export type CalTimed = CalItem & { at: number };

export const SOURCE_NAME: Record<V3Event["source"], string> = {
  needt: "Your events",
  google: "Google Calendar",
  apple: "Apple Calendar",
  outlook: "Outlook Calendar",
};

export interface CalendarInput {
  tasks: readonly V3Task[];
  events: readonly V3Event[];
  projects?: readonly ProjectLike[];
  /** calendarId → the calendar's name. */
  calendarNames?: ReadonlyMap<string, string>;
  /** Ids of the person's own calendars (GET /api/feeds). An event is the
   *  person's own only on one of these — workspace busy blocks
   *  (feedId "workspace-busy") are not. */
  ownCalendarIds?: ReadonlySet<string>;
  /** Ids of the calendars that take writes (`isWritableFeed`): the Needt
   *  ones and the synced ones the account can write to. */
  writableCalendarIds?: ReadonlySet<string>;
  /** "YYYY-MM-DD", the person's day. */
  today: string;
  hideDone: boolean;
}

function taskItem(
  t: V3Task,
  date: string,
  at: number | null,
  projects: readonly ProjectLike[]
): CalItem {
  return {
    id: t.id,
    date,
    at,
    // a drawn block is a timed one: the one rule; a loose row has its estimate
    len: at == null ? t.estimatedMinutes || 0 : taskMinutes(t, date),
    title: t.title,
    done: t.done,
    project: project(t.projectId, projects)?.name ?? null,
    entry: t,
  };
}

/** Name for a Needt-sourced event that is not on one of the person's
 *  calendars: a teammate's busy block. */
const BUSY_NAME = "Workspace";

/**
 * Whether the calendar may retitle, move, resize or delete this block: any
 * task, and a non-recurring event on a calendar that takes writes (the
 * person's own Needt calendar, or a synced Google / Outlook / CalDAV one the
 * account can write to; the writes go through the provider routes). Holiday,
 * contacts and subscribed feeds, and workspace busy blocks, stay read-only.
 * //todo: recurring events stay read-only until occurrences are expanded and
 * an edit can say "this one or the series".
 */
export const canEditEvent = (
  b: Pick<CalItem, "event" | "own" | "writable" | "recurring">
) => !b.event || ((!!b.own || !!b.writable) && !b.recurring);

function eventItem(
  e: V3Event,
  date: string,
  at: number | null,
  len: number,
  calendarName: string,
  own: boolean,
  writable: boolean
): CalItem {
  return {
    id: e.id,
    date,
    at,
    len,
    title: e.title,
    event: true,
    own,
    writable,
    recurring: !!e.isRecurring,
    location: e.location,
    source: e.source,
    entry: {
      kind: "event",
      id: e.id,
      title: e.title,
      startAt: e.startAt,
      endAt: e.endAt,
      isAllDay: e.isAllDay,
      calendarName,
    },
  };
}

/**
 * Where the calendar draws a task: the day, and the hour when it is a timed
 * block (`hour` null = a loose row), or null when it has no place. A task done
 * on an earlier day than its planned slot is a done row of the day it was
 * closed on: the slot it kept is stale (the scheduler already freed it), so it
 * is not drawn there on top of whatever now sits at that time.
 */
function placeOf(t: V3Task): { day: string; hour: number | null } | null {
  const hour = hourOf(t.scheduledStart);
  const closedDay = t.completedAt?.slice(0, 10);
  if (
    t.done &&
    t.scheduledStart &&
    closedDay &&
    closedDay < t.scheduledStart.slice(0, 10)
  )
    return { day: closedDay, hour: null };
  if (t.scheduledStart && hour != null && !t.noSlot)
    return { day: t.scheduledStart.slice(0, 10), hour };
  if (t.dueDate) return { day: t.dueDate, hour: null };
  return null;
}

export function calendarItems({
  tasks,
  events,
  projects = [],
  calendarNames,
  ownCalendarIds,
  writableCalendarIds,
  today,
  hideDone,
}: CalendarInput) {
  const live = tasks.filter(
    (t) => !t.trashedAt && (!isOverdue(t, today) || overdueWithHour(t, today))
  );
  const shown = hideDone ? live.filter((t) => !t.done) : live;
  const timed: CalTimed[] = [];
  const loose: CalItem[] = [];

  shown.forEach((t) => {
    const at = placeOf(t);
    if (!at) return;
    if (at.hour == null) loose.push(taskItem(t, at.day, null, projects));
    else timed.push(taskItem(t, at.day, at.hour, projects) as CalTimed);
  });

  events.forEach((e) => {
    if (!e.startAt) return;
    const own = e.source === "needt" && !!ownCalendarIds?.has(e.calendarId);
    const writable = own || !!writableCalendarIds?.has(e.calendarId);
    const name =
      calendarNames?.get(e.calendarId) ??
      (e.source === "needt" && !own ? BUSY_NAME : SOURCE_NAME[e.source]) ??
      "Calendar";
    const day = e.startAt.slice(0, 10);
    if (e.isAllDay) {
      // one all-day row on every day it covers (end exclusive)
      const last = e.endAt ? e.endAt.slice(0, 10) : addDays(day, 1);
      for (let d = day, i = 0; d < last && i < 62; d = addDays(d, 1), i++)
        loose.push(eventItem(e, d, null, 0, name, own, writable));
      if (last <= day)
        loose.push(eventItem(e, day, null, 0, name, own, writable));
      return;
    }
    const at = hourOf(e.startAt) ?? 0;
    const minutes = e.endAt ? minutesBetween(e.startAt, e.endAt) : 30;
    // a timed event past midnight is drawn on its first day, to the day's end
    const len = Math.max(15, Math.min(minutes, (24 - at) * 60));
    timed.push(eventItem(e, day, at, len, name, own, writable) as CalTimed);
  });

  const doneHidden = hideDone
    ? live.filter((t) => t.done && (t.scheduledStart || t.dueDate)).length
    : 0;
  // The done tasks Hide done took off the grid, by the day each would have
  // been drawn on (`placeOf`, the same rule the rows use): what a day line says.
  const doneHiddenByDay: Record<string, number> = {};
  if (hideDone)
    live.forEach((t) => {
      if (!t.done) return;
      const at = placeOf(t);
      if (at) doneHiddenByDay[at.day] = (doneHiddenByDay[at.day] ?? 0) + 1;
    });
  return { timed, loose, doneHidden, doneHiddenByDay };
}

/** Title for the Hide done toggle (prototype wording). */
export function hideDoneTitle(hideDone: boolean, doneN: number) {
  if (!hideDone) return "Hide completed tasks";
  if (!doneN) return "Done tasks are hidden — click to show";
  return `${doneN} ${doneN === 1 ? "done task hidden" : "done tasks hidden"} — click to show`;
}
