import type { Prisma } from "@prisma/client";

import { isTombstone } from "@/lib/calendar-tombstone";
import { addDays, newDate, newDateFromYMD } from "@/lib/date-utils";

const DAYS_EACH_WAY = 366;
/** Google reads an all-day event in the calendar's own zone, we store it in
 *  the server's: near the edge the two can disagree about being inside. */
const EDGE_DAYS = 2;

export interface GoogleSyncWindow {
  timeMin: Date;
  timeMax: Date;
}

/** What Google is asked for: a year back and a year ahead of now. */
export function getGoogleSyncWindow(reference = newDate()): GoogleSyncWindow {
  return {
    timeMin: addDays(reference, -DAYS_EACH_WAY),
    timeMax: addDays(reference, DAYS_EACH_WAY),
  };
}

/**
 * Rows whose absence from Google's answer means they are gone. An event
 * outside the window was not asked for, so its absence says nothing.
 */
export function insideGoogleWindow({
  timeMin,
  timeMax,
}: GoogleSyncWindow): Prisma.CalendarEventWhereInput {
  return {
    end: { gt: addDays(timeMin, EDGE_DAYS) },
    start: { lt: addDays(timeMax, -EDGE_DAYS) },
  };
}

const monthOf = (date: Date) => date.toISOString().slice(0, 7);

/**
 * A sync token keeps the window of the full sync that issued it, so an old one
 * never reports events further ahead. It is stored with the month it was issued
 * in; with any other month, or none (tokens from before January 2027), the next
 * sync is a full one and the window moves on.
 */
export function packSyncToken(token: string, now = newDate()): string {
  return `${monthOf(now)}|${token}`;
}

/** The token to send to Google, or null when a full sync is due. */
export function currentSyncToken(
  stored: string | null | undefined,
  now = newDate()
): string | null {
  const prefix = `${monthOf(now)}|`;
  return stored?.startsWith(prefix) ? stored.slice(prefix.length) : null;
}

type StoredEvent = {
  archivedAt: Date | null;
  syncStatus?: string | null;
  start: Date;
  end: Date;
};

/** From here on every row the sync archives is marked. */
const MARKED_SINCE = newDate("2027-01-03T00:00:00Z");

/**
 * Until January 2027 the sync asked for one calendar year and archived every
 * row outside it, with no mark. Such a row lies outside the year it was
 * archived in; it was hidden by the sync, not deleted by the person.
 */
function hiddenByYearWindow({ archivedAt, start, end }: StoredEvent): boolean {
  if (!archivedAt || archivedAt >= MARKED_SINCE) return false;
  const year = archivedAt.getFullYear();
  return (
    end <= newDateFromYMD(year, 0, 1) || start >= newDateFromYMD(year + 1, 0, 1)
  );
}

/** Archived by the person: Google still having it must not bring it back. */
export function staysArchived(existing: StoredEvent): boolean {
  return isTombstone(existing) && !hiddenByYearWindow(existing);
}
