import { calendar_v3, google } from "googleapis";

import { useSettingsStore } from "@/store/settings";

import { newDate, wallClockAsUtc, zonedWallToDate } from "./date-utils";
import { createGoogleOAuthClient } from "./google";
import { getGoogleSyncWindow } from "./google-sync-window";
import { logger } from "./logger";
import { EventChangeRefusal, shiftSeries } from "./series-shift";
import { TokenManager } from "./token-manager";

const LOG_SOURCE = "GoogleCalendar";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown error";
}

type GoogleEvent = calendar_v3.Schema$Event;

export async function getGoogleCalendarClient(
  accountId: string,
  userId: string
) {
  const tokenManager = TokenManager.getInstance();

  // Get tokens for the account
  let tokens = await tokenManager.getTokens(accountId, userId);

  if (!tokens) {
    throw new Error("No tokens found for account");
  }

  // Check if token is expired or about to expire (within 5 minutes)
  if (tokens.expiresAt.getTime() - Date.now() < 5 * 60 * 1000) {
    tokens = await tokenManager.refreshGoogleTokens(accountId, userId);
    if (!tokens) {
      throw new Error("Failed to refresh tokens");
    }
  }

  const oauth2Client = await createGoogleOAuthClient({
    redirectUrl: `${process.env.NEXTAUTH_URL}/api/auth/callback/google`,
  });

  // Set credentials
  oauth2Client.setCredentials({
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
  });

  // Create calendar client
  return google.calendar({ version: "v3", auth: oauth2Client });
}

export async function createGoogleEvent(
  accountId: string,
  userId: string,
  calendarId: string,
  event: {
    title: string;
    description?: string;
    location?: string;
    start: Date;
    end: Date;
    allDay?: boolean;
    isRecurring?: boolean;
    recurrenceRule?: string;
    timeZone?: string;
  }
) {
  const calendar = await getGoogleCalendarClient(accountId, userId);
  const timeZone = event.timeZone || useSettingsStore.getState().user.timeZone;

  // Format recurrence rule for Google Calendar
  const recurrence =
    event.isRecurring && event.recurrenceRule
      ? [
          event.recurrenceRule.startsWith("RRULE:")
            ? event.recurrenceRule
            : `RRULE:${event.recurrenceRule}`,
        ]
      : undefined;

  const response = await calendar.events.insert({
    calendarId,
    requestBody: {
      summary: event.title,
      description: event.description,
      location: event.location,
      start: {
        dateTime: event.allDay ? undefined : event.start.toISOString(),
        date: event.allDay
          ? event.start.toISOString().split("T")[0]
          : undefined,
        timeZone,
      },
      end: {
        dateTime: event.allDay ? undefined : event.end.toISOString(),
        date: event.allDay ? event.end.toISOString().split("T")[0] : undefined,
        timeZone,
      },
      recurrence,
    },
  });

  return response.data;
}

/**
 * A series' recurrence lines after it moved by `shift` (wall-clock ms) and/or
 * got a new rule. Skipped and added dates (`EXDATE`, `RDATE`) and the rule's
 * `UNTIL` move with it, or deleted meetings would come back. A new rule takes
 * the place of `RRULE` only.
 */
function recurrenceAfter(
  lines: string[],
  shift: number,
  zone: string,
  rule: string | undefined
): string[] {
  const moveOne = (token: string) => {
    const [, y, mo, d, h, mi, sec, z] =
      /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/.exec(token)!;
    const read = newDate(
      Date.UTC(+y, +mo - 1, +d, +(h ?? 0), +(mi ?? 0), +(sec ?? 0))
    );
    // An instant is moved on the series' wall clock, so a clock change
    // between the two dates does not shift it by an hour.
    const wall = z ? wallClockAsUtc(read, zone) : read;
    const moved = newDate(wall.getTime() + shift);
    const out = (z ? zonedWallToDate(moved, zone) : moved)
      .toISOString()
      .replace(/[-:]|\.\d{3}|Z/g, "");
    return h === undefined ? out.slice(0, 8) : `${out}${z}`;
  };
  const move = (text: string) =>
    shift === 0 ? text : text.replace(/\d{8}(T\d{6}Z?)?/g, moveOne);

  return lines.map((line) => {
    if (/^RRULE:/i.test(line)) {
      const next = rule ?? line;
      return next.replace(/UNTIL=([0-9TZ]+)/i, (_, until) => {
        return `UNTIL=${move(until)}`;
      });
    }
    if (!/^(EXDATE|RDATE)/i.test(line)) return line;
    const colon = line.indexOf(":");
    return line.slice(0, colon + 1) + move(line.slice(colon + 1));
  });
}

/** The new start and end of a Google series, or nothing when they stay. */
function googleSeriesTimes(
  master: calendar_v3.Schema$Event,
  edited: calendar_v3.Schema$Event,
  put: { start?: Date; end?: Date; allDay?: boolean },
  fallbackZone: string
) {
  const allDay = !!master.start?.date;
  if (put.allDay !== undefined && put.allDay !== allDay) {
    throw new EventChangeRefusal(
      "Switch a repeating event to or from all day in your calendar app."
    );
  }
  const zone = master.start?.timeZone || fallbackZone;
  const wall = (date: Date) => (allDay ? date : wallClockAsUtc(date, zone));
  const span = (of: calendar_v3.Schema$Event) => ({
    start: wall(newDate((of.start?.dateTime ?? of.start?.date)!)),
    end: wall(newDate((of.end?.dateTime ?? of.end?.date)!)),
  });
  const moved = shiftSeries(
    span(master),
    span(edited),
    {
      start: put.start && wall(put.start),
      end: put.end && wall(put.end),
    },
    !(master.recurrence ?? []).some((line) =>
      /;BY(DAY|MONTHDAY|YEARDAY|WEEKNO|MONTH|SETPOS)=|:BY/i.test(line)
    )
  );
  if (!moved) return { times: {}, shift: 0, zone };
  const shift = moved.start.getTime() - span(master).start.getTime();
  const value = (at: Date) =>
    allDay
      ? { date: at.toISOString().slice(0, 10) }
      : { dateTime: zonedWallToDate(at, zone).toISOString(), timeZone: zone };
  return {
    times: { start: value(moved.start), end: value(moved.end) },
    shift,
    zone,
  };
}

export async function updateGoogleEvent(
  accountId: string,
  userId: string,
  calendarId: string,
  eventId: string,
  event: {
    title?: string;
    description?: string;
    location?: string;
    start?: Date;
    end?: Date;
    allDay?: boolean;
    isRecurring?: boolean;
    recurrenceRule?: string;
    mode?: "single" | "series";
    timeZone?: string;
  },
  clientFactory: typeof getGoogleCalendarClient = getGoogleCalendarClient
) {
  const calendar = await clientFactory(accountId, userId);
  const timeZone = event.timeZone || useSettingsStore.getState().user.timeZone;

  const at = (date: Date | undefined, zone: string = timeZone) =>
    date
      ? {
          dateTime: event.allDay ? undefined : date.toISOString(),
          date: event.allDay ? date.toISOString().split("T")[0] : undefined,
          timeZone: zone,
        }
      : undefined;
  const recurrence = event.recurrenceRule
    ? [
        event.recurrenceRule.startsWith("RRULE:")
          ? event.recurrenceRule
          : `RRULE:${event.recurrenceRule}`,
      ]
    : undefined;
  const words = {
    summary: event.title,
    description: event.description,
    location: event.location,
  };

  try {
    // Get the event to check if it's part of a series
    const existingEvent = await calendar.events.get({
      calendarId,
      eventId,
    });
    const seriesId = existingEvent.data.recurringEventId;

    // "All events": the series moves by what this occurrence moved by.
    if (event.mode === "series" && seriesId) {
      const master = await calendar.events.get({
        calendarId,
        eventId: seriesId,
      });
      const { times, shift, zone } = googleSeriesTimes(
        master.data,
        existingEvent.data,
        event,
        timeZone
      );
      const rule = recurrence?.[0];
      const lines =
        shift === 0 && !rule
          ? undefined
          : recurrenceAfter(master.data.recurrence ?? [], shift, zone, rule);
      const response = await calendar.events.patch({
        calendarId,
        eventId: seriesId,
        requestBody: { ...words, ...times, recurrence: lines },
      });
      return response.data;
    }

    // The id is the occurrence the person tapped: change exactly that one.
    // A series' own id would change every occurrence.
    if (event.mode === "single" && existingEvent.data.recurrence && !seriesId) {
      throw new EventChangeRefusal(
        "Open one occurrence to change only that one."
      );
    }
    const response = await calendar.events.patch({
      calendarId,
      eventId,
      requestBody: {
        ...words,
        start: at(event.start),
        end: at(event.end),
        recurrence: event.mode === "single" ? undefined : recurrence,
      },
    });
    return response.data;
  } catch (error) {
    logger.error(
      "Failed to update Google Calendar event",
      { calendarId, eventId, error: errorMessage(error) },
      LOG_SOURCE
    );
    throw error;
  }
}

export async function deleteGoogleEvent(
  accountId: string,
  userId: string,
  calendarId: string,
  eventId: string,
  mode: "single" | "series" = "single",
  // Test seam: lets callers inject a calendar client. Defaults to the real one.
  getClient: typeof getGoogleCalendarClient = getGoogleCalendarClient
) {
  const calendar = await getClient(accountId, userId);

  try {
    // Get the event so we can distinguish a recurring master from an expanded
    // occurrence (a master has `recurrence` but no `recurringEventId`).
    const event = await calendar.events.get({
      calendarId,
      eventId,
    });

    // For series deletion, target the master recurring event id.
    if (mode === "series") {
      if (event.data.recurringEventId) {
        await calendar.events.delete({
          calendarId,
          eventId: event.data.recurringEventId,
        });
        return;
      }
    }

    // Safety guard: never single-delete a recurring master id. Google treats
    // deleting a master as deleting the WHOLE series, which would be worse than
    // the wrong-occurrence bug this fix addresses. A single delete must target
    // an expanded occurrence; refuse a master and let the caller use series mode.
    // Guard for ANY non-"series" mode (not just "single"): the DELETE route
    // forwards `mode` from request JSON untyped, so a malformed/missing value
    // must not slip past the guard and erase the series.
    if (
      mode !== "series" &&
      event.data.recurrence &&
      !event.data.recurringEventId
    ) {
      throw new Error(
        "Refusing single-occurrence delete of a recurring master event; use series mode to delete the whole series."
      );
    }

    // For single-occurrence deletions, the provided eventId already identifies
    // the clicked occurrence (an expanded instance id for recurring events, or
    // the event's own id otherwise), so delete it directly. Do NOT re-query for
    // the "next upcoming" instance, which would delete the wrong occurrence.
    await calendar.events.delete({
      calendarId,
      eventId,
    });
  } catch (error) {
    logger.error(
      "Failed to delete Google Calendar event",
      { calendarId, eventId, error: errorMessage(error) },
      LOG_SOURCE
    );
    throw error;
  }
}

export default async function getGoogleEvent(
  accountId: string,
  userId: string,
  calendarId: string,
  eventId: string
) {
  const googleCalendarClient = await getGoogleCalendarClient(accountId, userId);

  try {
    // Get the event
    const eventResponse = await googleCalendarClient.events.get({
      calendarId,
      eventId,
    });
    const event = eventResponse.data;
    // Initialize instances array
    const instances: GoogleEvent[] = [];
    let masterEvent = event;

    // If this is an instance of a recurring event
    if (event.recurringEventId) {
      try {
        // Get the master event
        const masterResponse = await googleCalendarClient.events.get({
          calendarId,
          eventId: event.recurringEventId,
        });
        masterEvent = masterResponse.data;
      } catch (error) {
        logger.warn(
          "Failed to get master event, using the instance",
          {
            eventId: event.id ?? null,
            recurringEventId: event.recurringEventId,
            error: errorMessage(error),
          },
          LOG_SOURCE
        );
        // If we can't get the master event, use the instance
        masterEvent = event;
      }
    }

    // If this is a recurring event (either master or we found the master)
    if (masterEvent.recurrence) {
      // Google pages instances (250 by default); the caller archives every
      // instance missing from this list, so a partial list would hide the rest.
      const { timeMin, timeMax } = getGoogleSyncWindow();
      let pageToken: string | undefined;
      do {
        const instancesResponse = await googleCalendarClient.events.instances({
          calendarId,
          eventId: masterEvent.id || "", // Ensure non-null string
          timeMin: timeMin.toISOString(),
          timeMax: timeMax.toISOString(),
          maxResults: 250,
          pageToken,
        });
        instances.push(...(instancesResponse?.data?.items || []));
        pageToken = instancesResponse?.data?.nextPageToken || undefined;
      } while (pageToken);
      logger.debug(
        "Fetched recurring event instances",
        { eventId: masterEvent.id ?? null, count: instances.length },
        LOG_SOURCE
      );
    }

    return {
      event: masterEvent,
      instances,
    };
  } catch (error) {
    logger.error(
      "Failed to sync Google Calendar event",
      { calendarId, eventId, error: errorMessage(error) },
      LOG_SOURCE
    );
    throw error;
  }
}
