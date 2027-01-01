import { personalBusyBlocks } from "@/services/personal-time/service";
import {
  blockingEventWhere,
  pushedBlockExternalIds,
  resolveBusyFeedIds,
} from "@/services/scheduling/busy-feeds";
import {
  type WorkHoursWindow,
  applyFlexibleHoursOverrides,
} from "@/services/scheduling/engine";
import {
  heldBusyBlocks,
  heldTasksSelect,
  heldTasksWhere,
} from "@/services/scheduling/held-busy";
import type { Prisma } from "@prisma/client";

import { addDays, formatInTimeZone, fromZonedTime } from "@/lib/date-utils";
import { expandPersonalBlocks } from "@/lib/personal-time";
import { prisma } from "@/lib/prisma";

export interface BusySpan {
  start: Date;
  end: Date;
}

type Client = typeof prisma | Prisma.TransactionClient;

const notCancelled: Prisma.CalendarEventWhereInput = {
  OR: [{ status: null }, { status: { not: "cancelled" } }],
};

const dateKey = (date: Date) => formatInTimeZone(date, "UTC", "yyyy-MM-dd");

/** "24:00" is the next day's midnight. */
function instant(day: string, time: string, timeZone: string) {
  if (time !== "24:00") return fromZonedTime(`${day}T${time}:00`, timeZone);
  const next = dateKey(addDays(new Date(`${day}T12:00:00Z`), 1));
  return fromZonedTime(`${next}T00:00:00`, timeZone);
}

/** What a date override takes out of a whole day, as the scheduler reads it. */
async function overrideSpans(
  userId: string,
  from: Date,
  to: Date,
  timeZone: string,
  client: Client
): Promise<BusySpan[]> {
  const rows = await client.flexibleHoursOverride.findMany({
    where: { userId, date: { gte: addDays(from, -2), lte: addDays(to, 2) } },
  });
  const byDay = new Map<string, typeof rows>();
  for (const row of rows) {
    const day = dateKey(row.date);
    byDay.set(day, [...(byDay.get(day) ?? []), row]);
  }
  return [...byDay].flatMap(([day, overrides]) => {
    const free = applyFlexibleHoursOverrides(
      [{ start: "00:00", end: "24:00" }],
      overrides.map((o) => ({
        date: day,
        kind: o.kind,
        startTime: o.startTime,
        endTime: o.endTime,
      }))
    );
    const taken: WorkHoursWindow[] = [];
    let cursor = "00:00";
    for (const window of free) {
      if (window.start > cursor) {
        taken.push({ start: cursor, end: window.start });
      }
      cursor = window.end;
    }
    if (cursor < "24:00") taken.push({ start: cursor, end: "24:00" });
    return taken.map((window) => ({
      start: instant(day, window.start, timeZone),
      end: instant(day, window.end, timeZone),
    }));
  });
}

/**
 * Time the owner of a booking page cannot give away between `from` and `to`,
 * read the way the scheduler reads it: the calendars that block scheduling,
 * tasks holding time, personal time and date overrides. Two things differ:
 * all-day events that are not "free" close their day (a guest must not book a
 * day off), and repeating events of the Needt calendar are expanded.
 * Confirmed bookings are not here: they carry their own buffers.
 */
export async function ownerBusyTime(
  userId: string,
  from: Date,
  to: Date,
  timeZone: string,
  client: Client = prisma
): Promise<BusySpan[]> {
  const settings = await client.autoScheduleSettings.findUnique({
    where: { userId },
    select: { excludedCalendars: true },
  });
  const feedIds = await resolveBusyFeedIds(
    userId,
    settings?.excludedCalendars,
    client
  );
  const blocking: Prisma.CalendarEventWhereInput = {
    ...blockingEventWhere,
    archivedAt: null,
    feedId: { in: feedIds },
    feed: { userId, enabled: true },
    start: { lt: to },
    AND: [
      notCancelled,
      {
        OR: [
          { description: null },
          { NOT: { description: { startsWith: "[NEEDT_DAY_BLOCK]" } } },
        ],
      },
    ],
  };
  const [events, repeating, pushed, held, personal, overrides] =
    await Promise.all([
      client.calendarEvent.findMany({
        where: { ...blocking, end: { gt: from } },
        select: { start: true, end: true, externalEventId: true },
      }),
      // A series of the Needt calendar is one row; synced calendars store
      // every occurrence and are read above.
      client.calendarEvent.findMany({
        where: {
          ...blocking,
          feed: { userId, enabled: true, type: "LOCAL" },
          isRecurring: true,
          recurrenceRule: { not: null },
          masterEventId: null,
        },
        select: {
          id: true,
          title: true,
          start: true,
          end: true,
          recurrenceRule: true,
        },
      }),
      pushedBlockExternalIds(userId, client),
      client.task.findMany({
        where: heldTasksWhere(userId, from, to),
        select: heldTasksSelect,
      }),
      personalBusyBlocks(userId, from, to, client),
      overrideSpans(userId, from, to, timeZone, client),
    ]);
  const occurrences = expandPersonalBlocks(
    repeating.map((event) => ({
      id: event.id,
      kind: "custom",
      title: event.title,
      emoji: null,
      color: null,
      start: event.start,
      end: event.end,
      rrule: event.recurrenceRule,
      sourceEventId: null,
    })),
    { from, to, timeZone }
  );
  return [
    // A copy of a task block we pushed to a calendar: the task holds that time.
    ...events.filter(
      (event) => !event.externalEventId || !pushed.has(event.externalEventId)
    ),
    ...occurrences,
    ...heldBusyBlocks(held, new Set(), from, to),
    ...personal,
    ...overrides,
  ].map(({ start, end }) => ({ start, end }));
}
