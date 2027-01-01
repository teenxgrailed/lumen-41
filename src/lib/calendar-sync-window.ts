import type { Prisma } from "@prisma/client";

import { addDays, newDate } from "@/lib/date-utils";

/** A provider reads an all-day event in the calendar's own zone, we store it in
 *  the server's: near the edge the two can disagree about being inside. */
const EDGE_DAYS = 2;

/** The days a full sync asks the provider for. */
export interface CalendarSyncWindow {
  timeMin: Date;
  timeMax: Date;
}

/**
 * Rows whose absence from a full answer means they are gone. An event outside
 * the window was not asked for, so its absence says nothing.
 */
export function insideSyncWindow({
  timeMin,
  timeMax,
}: CalendarSyncWindow): Prisma.CalendarEventWhereInput {
  return {
    end: { gt: addDays(timeMin, EDGE_DAYS) },
    start: { lt: addDays(timeMax, -EDGE_DAYS) },
  };
}

const monthOf = (date: Date) => date.toISOString().slice(0, 7);

/**
 * A Google sync token and an Outlook delta token keep the window of the full
 * sync that issued them, so an old one never reports events further ahead. It
 * is stored with the month it was issued in; with any other month, or none
 * (tokens from before January 2027), the next sync is a full one and the window
 * moves on.
 */
export function packSyncToken(token: string, now = newDate()): string {
  return `${monthOf(now)}|${token}`;
}

/** The token to send to the provider, or null when a full sync is due. */
export function currentSyncToken(
  stored: string | null | undefined,
  now = newDate()
): string | null {
  const prefix = `${monthOf(now)}|`;
  return stored?.startsWith(prefix) ? stored.slice(prefix.length) : null;
}
