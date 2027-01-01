import { Prisma } from "@prisma/client";

import { newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

export interface AdminHiddenCalendarEvents {
  /** Connected Google calendars that are switched on. */
  calendars: {
    total: number;
    /** Read in full since the window moves with time (their token has a month). */
    reread: number;
    /** Synced within the last day. */
    syncedToday: number;
    withError: number;
  };
  /** Events of those calendars. */
  events: {
    shown: number;
    /** Shown and starting in 2027 or later. */
    shownFrom2027: number;
    /** Hidden by the sync, with its mark: Google no longer returned them. */
    hiddenMarked: number;
    /**
     * Hidden without a mark, and outside the calendar year they were hidden in:
     * what the old one-year window hid. Falls as calendars are read again.
     */
    hiddenByYear: number;
    /** Of those, starting in 2027 or later. */
    hiddenByYearFrom2027: number;
    /** Hidden without a mark, inside that year: deleted by a person or at Google. */
    hiddenOther: number;
  };
  /** People with at least one event in `hiddenByYear`. */
  peopleWithHiddenByYear: number;
  notes: string[];
  generatedAt: string;
}

type Row = Record<
  | "total"
  | "reread"
  | "syncedToday"
  | "withError"
  | "shown"
  | "shownFrom2027"
  | "hiddenMarked"
  | "hiddenByYear"
  | "hiddenByYearFrom2027"
  | "hiddenOther"
  | "people",
  number
>;

const googleFeeds = Prisma.sql`
  SELECT "id", "userId", "syncToken", "lastSync", "error"
  FROM "CalendarFeed"
  WHERE "type" = 'GOOGLE' AND "enabled" = true`;

/** Sums only: no title, person or calendar leaves this function. */
export async function getAdminHiddenCalendarEvents(
  now: Date = newDate()
): Promise<AdminHiddenCalendarEvents> {
  const dayAgo = newDate(now.getTime() - 24 * 60 * 60 * 1000);
  const [[feeds], [events]] = await Promise.all([
    prisma.$queryRaw<Row[]>`
      SELECT
        COUNT(*)::int AS "total",
        COUNT(*) FILTER (WHERE "syncToken" ~ '^[0-9]{4}-[0-9]{2}[|]')::int AS "reread",
        COUNT(*) FILTER (WHERE "lastSync" >= ${dayAgo})::int AS "syncedToday",
        COUNT(*) FILTER (WHERE "error" IS NOT NULL)::int AS "withError"
      FROM (${googleFeeds}) feed`,
    prisma.$queryRaw<Row[]>`
      SELECT
        COUNT(*) FILTER (WHERE "archivedAt" IS NULL)::int AS "shown",
        COUNT(*) FILTER (WHERE "archivedAt" IS NULL AND "from2027")::int AS "shownFrom2027",
        COUNT(*) FILTER (WHERE "archivedAt" IS NOT NULL AND "marked")::int AS "hiddenMarked",
        COUNT(*) FILTER (WHERE "archivedAt" IS NOT NULL AND NOT "marked" AND "otherYear")::int AS "hiddenByYear",
        COUNT(*) FILTER (WHERE "archivedAt" IS NOT NULL AND NOT "marked" AND "otherYear" AND "from2027")::int AS "hiddenByYearFrom2027",
        COUNT(*) FILTER (WHERE "archivedAt" IS NOT NULL AND NOT "marked" AND NOT "otherYear")::int AS "hiddenOther",
        COUNT(DISTINCT "userId") FILTER (WHERE "archivedAt" IS NOT NULL AND NOT "marked" AND "otherYear")::int AS "people"
      FROM (
        SELECT
          event."archivedAt",
          feed."userId",
          event."start" >= '2027-01-01' AS "from2027",
          event."syncStatus" IS NOT DISTINCT FROM 'REMOVED_UPSTREAM' AS "marked",
          COALESCE(
            event."end" <= date_trunc('year', event."archivedAt")
              OR event."start" >= date_trunc('year', event."archivedAt") + interval '1 year',
            false
          ) AS "otherYear"
        FROM "CalendarEvent" event
        JOIN (${googleFeeds}) feed ON feed."id" = event."feedId"
        WHERE event."externalEventId" IS NOT NULL
      ) row`,
  ]);
  return {
    calendars: {
      total: feeds.total,
      reread: feeds.reread,
      syncedToday: feeds.syncedToday,
      withError: feeds.withError,
    },
    events: {
      shown: events.shown,
      shownFrom2027: events.shownFrom2027,
      hiddenMarked: events.hiddenMarked,
      hiddenByYear: events.hiddenByYear,
      hiddenByYearFrom2027: events.hiddenByYearFrom2027,
      hiddenOther: events.hiddenOther,
    },
    peopleWithHiddenByYear: events.people,
    notes: [
      "hiddenByYear can keep a few rows for good: events deleted at Google since, or by the person in another year than the event's.",
      "reread stays 0 when Google returns no sync token; then syncedToday says which calendars were read.",
    ],
    generatedAt: now.toISOString(),
  };
}
