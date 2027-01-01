import { Client } from "@microsoft/microsoft-graph-client";

import {
  type CalendarEventSyncInput,
  persistGoogleCalendarEvents,
} from "@/lib/calendar-db";
import {
  type CalendarSyncWindow,
  currentSyncToken,
  packSyncToken,
} from "@/lib/calendar-sync-window";
import { REMOVED_UPSTREAM } from "@/lib/calendar-tombstone";
import { createAllDayDate, newDate } from "@/lib/date-utils";
import { getGoogleSyncWindow } from "@/lib/google-sync-window";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "OutlookSync";
const PAGE_SIZE = 200;
const GRAPH_ORIGIN = "https://graph.microsoft.com/";

/* One header: a second `Prefer` would replace the first. Times come back in
   UTC and descriptions as text. */
const PREFER = `odata.maxpagesize=${PAGE_SIZE}, outlook.timezone="UTC", outlook.body-content-type="text"`;

interface GraphTime {
  dateTime: string;
  timeZone?: string;
}

export interface OutlookEvent {
  id: string;
  subject?: string | null;
  body?: { content?: string | null } | null;
  start?: GraphTime | null;
  end?: GraphTime | null;
  location?: { displayName?: string | null } | null;
  isAllDay?: boolean;
  isCancelled?: boolean;
  showAs?: string;
  responseStatus?: { response?: string } | null;
  createdDateTime?: string;
  lastModifiedDateTime?: string;
  organizer?: {
    emailAddress?: { name?: string; address?: string };
  } | null;
  attendees?: {
    emailAddress?: { name?: string; address?: string };
    status?: { response?: string };
  }[];
  seriesMasterId?: string | null;
  type?: string;
}

/** The same stretch of time Google is asked for. */
export const getOutlookSyncWindow: (reference?: Date) => CalendarSyncWindow =
  getGoogleSyncWindow;

/** UTC as `PREFER` asks for it: "2027-01-05T09:00:00.0000000", no offset. */
const instant = (time: GraphTime) => newDate(`${time.dateTime.slice(0, 19)}Z`);

/**
 * An all-day event starts at midnight of its date. Should Graph have moved
 * that midnight into UTC, the nearest midnight is still the right date.
 */
const calendarDate = (time: GraphTime) =>
  createAllDayDate(
    newDate(instant(time).getTime() + 12 * 60 * 60_000)
      .toISOString()
      .slice(0, 10)
  );

const responseName = (response?: string) =>
  response === "tentativelyAccepted"
    ? "tentative"
    : response === "none" || response === "notResponded"
      ? "needsAction"
      : response;

/** Null for what is not on the calendar: cancelled meetings, unusable rows. */
export function toCalendarEvent(
  event: OutlookEvent
): CalendarEventSyncInput | null {
  if (!event.id || event.isCancelled) return null;
  if (!event.start?.dateTime || !event.end?.dateTime) return null;

  const allDay = Boolean(event.isAllDay);
  const read = allDay ? calendarDate : instant;
  const organizer = event.organizer?.emailAddress;

  return {
    externalEventId: event.id,
    title: event.subject || "Untitled Event",
    description: event.body?.content?.trim() || undefined,
    start: read(event.start),
    end: read(event.end),
    location: event.location?.displayName || undefined,
    isRecurring: Boolean(event.seriesMasterId),
    recurringEventId: event.seriesMasterId ?? undefined,
    allDay,
    // "cancelled" is what the scheduler's readers know; those never get here.
    status: event.showAs === "tentative" ? "tentative" : "confirmed",
    /* Shown as free, or as working from somewhere else, takes no time.
       Tentative does, as a tentative Google event does. */
    transparent: event.showAs === "free" || event.showAs === "workingElsewhere",
    selfDeclined: event.responseStatus?.response === "declined",
    created: event.createdDateTime ? newDate(event.createdDateTime) : undefined,
    lastModified: event.lastModifiedDateTime
      ? newDate(event.lastModifiedDateTime)
      : undefined,
    organizer: organizer
      ? { name: organizer.name, email: organizer.address }
      : undefined,
    attendees: event.attendees?.map((attendee) => ({
      name: attendee.emailAddress?.name,
      email: attendee.emailAddress?.address ?? "",
      status: responseName(attendee.status?.response),
    })),
    syncStatus: "SYNCED",
  };
}

/** All pages of a list or a delta round, and the link the round ends with. */
async function readPages(client: Client, url: string) {
  const items: OutlookEvent[] = [];
  let next: string | undefined = url;
  let deltaLink: string | undefined;
  while (next) {
    const response: {
      value?: OutlookEvent[];
      "@odata.nextLink"?: string;
      "@odata.deltaLink"?: string;
    } = await client.api(next).header("Prefer", PREFER).get();
    items.push(...(response.value ?? []));
    next = response["@odata.nextLink"];
    deltaLink = response["@odata.deltaLink"] ?? deltaLink;
  }
  return { items, deltaLink };
}

const statusOf = (error: unknown) =>
  Number((error as { statusCode?: number } | null)?.statusCode);

/** 410 Gone, or the error codes Graph uses for a state it has dropped. */
function isExpiredDeltaState(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  return statusOf(error) === 410 || /syncState|resync/i.test(code);
}

/** Worth failing the run over: the sign-in, throttling, an outage, no network. */
function isRetryable(error: unknown): boolean {
  const status = statusOf(error);
  return !(status >= 400 && status < 500) || status === 401 || status === 429;
}

const viewQuery = ({ timeMin, timeMax }: CalendarSyncWindow) =>
  `startDateTime=${timeMin.toISOString()}&endDateTime=${timeMax.toISOString()}`;

/**
 * The delta query only answers "did anything change". When it says yes, the
 * whole window is read again through `calendarView`, which gives every
 * occurrence with all its fields; the delta answer gives most occurrences as
 * bare ids and times, and deleted, moved and excepted ones need joining back to
 * their series.
 */
export async function syncOutlookCalendar(
  client: Client,
  feed: { id: string; url: string },
  /** As stored on the feed; see `packSyncToken`. */
  storedSyncToken?: string | null,
  forceFullSync?: boolean
) {
  const startedAt = newDate();
  const window = getOutlookSyncWindow(startedAt);
  const calendar = `/me/calendars/${encodeURIComponent(feed.url)}`;
  const stored = forceFullSync
    ? null
    : currentSyncToken(storedSyncToken, startedAt);
  let deltaLink: string | undefined;
  let changed = false;

  // Tokens of the earlier importer are not links; they start over.
  if (stored?.startsWith(GRAPH_ORIGIN)) {
    try {
      const round = await readPages(client, stored);
      deltaLink = round.deltaLink;
      if (round.items.length === 0 && deltaLink) {
        return {
          processedEventIds: new Set<string>(),
          nextSyncToken: packSyncToken(deltaLink, startedAt),
        };
      }
      changed = true;
    } catch (error) {
      if (!isExpiredDeltaState(error)) throw error;
      logger.info(
        "Outlook delta state expired; reading the calendar again",
        { feedId: feed.id },
        LOG_SOURCE
      );
    }
  }

  // Taken before the read, so a change made during it shows up next time.
  if (!changed) {
    try {
      deltaLink = (
        await readPages(
          client,
          `${calendar}/calendarView/delta?${viewQuery(window)}`
        )
      ).deltaLink;
    } catch (error) {
      if (isRetryable(error)) throw error;
      // Without it every sync reads the window, which is still correct.
      logger.warn(
        "Outlook calendar has no delta query",
        { feedId: feed.id, status: statusOf(error) },
        LOG_SOURCE
      );
    }
  }

  const { items } = await readPages(
    client,
    `${calendar}/calendarView?${viewQuery(window)}&$top=${PAGE_SIZE}`
  );
  const events = items
    .map(toCalendarEvent)
    .filter((event): event is CalendarEventSyncInput => event !== null);

  // A save that fails fails the run: the caller keeps the old token.
  await persistGoogleCalendarEvents({
    feedId: feed.id,
    events,
    replaceWindow: window,
  });
  // The earlier importer also kept a row per series, on top of its first
  // occurrence.
  await prisma.calendarEvent.updateMany({
    where: { feedId: feed.id, isMaster: true, archivedAt: null },
    data: { archivedAt: newDate(), syncStatus: REMOVED_UPSTREAM },
  });

  return {
    processedEventIds: new Set(events.map((event) => event.externalEventId)),
    nextSyncToken: deltaLink && packSyncToken(deltaLink, startedAt),
  };
}
