import { NextRequest, NextResponse } from "next/server";

import { holdProviderDelete } from "@/services/calendar/deferred-delete";
import { Prisma } from "@prisma/client";
import { GaxiosError } from "gaxios";
import { calendar_v3 } from "googleapis";

import { authenticateRequest } from "@/lib/auth/api-auth";
import {
  deleteCalendarEvent,
  getEvent,
  validateEvent,
} from "@/lib/calendar-db";
import { insideSyncWindow } from "@/lib/calendar-sync-window";
import { REMOVED_UPSTREAM } from "@/lib/calendar-tombstone";
import { createAllDayDate, newDate } from "@/lib/date-utils";
import getGoogleEvent, {
  createGoogleEvent,
  deleteGoogleEvent,
  updateGoogleEvent,
} from "@/lib/google-calendar";
import { getGoogleSyncWindow, staysArchived } from "@/lib/google-sync-window";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { EventChangeRefusal } from "@/lib/series-shift";

const LOG_SOURCE = "GoogleEventsAPI";

type GoogleEvent = calendar_v3.Schema$Event;

async function upsertActiveGoogleEvent(
  data: Prisma.CalendarEventUncheckedCreateInput
) {
  const existing = data.externalEventId
    ? await prisma.calendarEvent.findFirst({
        where: {
          feedId: data.feedId,
          externalEventId: data.externalEventId,
        },
      })
    : null;
  if (existing?.archivedAt && staysArchived(existing)) return existing;
  if (existing) {
    return prisma.calendarEvent.update({
      where: { id: existing.id },
      data: existing.archivedAt
        ? { ...data, archivedAt: null, syncStatus: null }
        : data,
    });
  }
  return prisma.calendarEvent.create({ data });
}

// Helper function to write event to database
async function writeEventToDatabase(
  feedId: string,
  event: GoogleEvent,
  instances?: GoogleEvent[]
) {
  if (!event.id) throw new Error("Google event ID is required");
  const isRecurring = !!event.recurrence;
  const isAllDay = event.start ? !event.start.dateTime : false;

  if (!isRecurring) {
    // Create the master event only if not recurring
    const masterEvent = await upsertActiveGoogleEvent({
      feedId,
      externalEventId: event.id,
      title: event.summary || "Untitled Event",
      description: event.description || "",
      start: isAllDay
        ? createAllDayDate(event.start?.date || "")
        : newDate(event.start?.dateTime || event.start?.date || ""),
      end: isAllDay
        ? createAllDayDate(event.end?.date || "")
        : newDate(event.end?.dateTime || event.end?.date || ""),
      location: event.location,
      isRecurring: isRecurring,
      recurrenceRule: event.recurrence?.[0],
      allDay: isAllDay,
      status: event.status,
      sequence: event.sequence,
      created: event.created ? newDate(event.created) : undefined,
      lastModified: event.updated ? newDate(event.updated) : undefined,
      organizer: event.organizer
        ? {
            name: event.organizer.displayName,
            email: event.organizer.email,
          }
        : undefined,
      attendees: event.attendees?.map((a) => ({
        name: a.displayName,
        email: a.email,
        status: a.responseStatus,
      })),
    });
    return masterEvent;
  }

  // Create instances if any
  const createdInstances = [];
  if (instances) {
    const instanceIds = instances.flatMap((instance) =>
      instance.id ? [instance.id] : []
    );
    await prisma.calendarEvent.updateMany({
      where: {
        feedId,
        recurringEventId: event.id,
        archivedAt: null,
        ...(instanceIds.length > 0
          ? { externalEventId: { notIn: instanceIds } }
          : {}),
        // Instances are only fetched for this window.
        ...insideSyncWindow(getGoogleSyncWindow()),
      },
      data: { archivedAt: newDate(), syncStatus: REMOVED_UPSTREAM },
    });
    for (const instance of instances) {
      const instanceIsAllDay = instance.start
        ? !instance.start.dateTime
        : false;

      const createdInstance = await upsertActiveGoogleEvent({
        feedId,
        externalEventId: instance.id,
        title: instance.summary || "Untitled Event",
        description: instance.description || "",
        start: instanceIsAllDay
          ? createAllDayDate(instance.start?.date || "")
          : newDate(instance.start?.dateTime || instance.start?.date || ""),
        end: instanceIsAllDay
          ? createAllDayDate(instance.end?.date || "")
          : newDate(instance.end?.dateTime || instance.end?.date || ""),
        location: instance.location,
        isRecurring: true,
        recurrenceRule: event.recurrence?.[0],
        recurringEventId: instance.recurringEventId,
        allDay: instanceIsAllDay,
        status: instance.status,
        sequence: instance.sequence,
        created: instance.created ? newDate(instance.created) : undefined,
        lastModified: instance.updated ? newDate(instance.updated) : undefined,
        organizer: instance.organizer
          ? {
              name: instance.organizer.displayName,
              email: instance.organizer.email,
            }
          : undefined,
        attendees: instance.attendees?.map((a) => ({
          name: a.displayName,
          email: a.email,
          status: a.responseStatus,
        })),
      });
      createdInstances.push(createdInstance);
    }
  }

  return createdInstances;
}

// Create a new event
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request, LOG_SOURCE);
    if ("response" in auth) {
      return auth.response;
    }

    const userId = auth.userId;

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const { feedId, ...eventData } = body;

    // Check if the feed belongs to the current user
    const feed = await prisma.calendarFeed.findUnique({
      where: {
        id: feedId,
        userId,
      },
      include: {
        account: true,
      },
    });

    if (!feed || feed.type !== "GOOGLE" || !feed.url || !feed.accountId) {
      return NextResponse.json(
        { error: "Invalid calendar feed" },
        { status: 400 }
      );
    }

    // Create event in Google Calendar
    const googleEvent = await createGoogleEvent(
      feed.accountId,
      userId,
      feed.url,
      {
        title: eventData.title,
        description: eventData.description,
        location: eventData.location,
        start: newDate(eventData.start),
        end: newDate(eventData.end),
        allDay: eventData.allDay,
        isRecurring: eventData.isRecurring,
        recurrenceRule: eventData.recurrenceRule,
      }
    );

    if (!googleEvent.id) {
      throw new Error("Failed to get event ID from Google Calendar");
    }

    // Sync the new event to our database
    const { event, instances } = await getGoogleEvent(
      feed.accountId,
      userId,
      feed.url,
      googleEvent.id
    );

    // Create the event record(s) in our database
    const records = await writeEventToDatabase(feed.id, event, instances);

    return NextResponse.json(records);
  } catch (error) {
    logger.error(
      "Failed to create Google calendar event:",
      {
        error: error instanceof Error ? error.message : String(error),
      },
      LOG_SOURCE
    );
    if (error instanceof GaxiosError && Number(error.code) === 401) {
      return NextResponse.json(
        { error: "Authentication failed. Please try signing in again." },
        { status: 401 }
      );
    }
    return NextResponse.json(
      { error: "Failed to create event" },
      { status: 500 }
    );
  }
}

// Update an event
export async function PUT(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request, LOG_SOURCE);
    if ("response" in auth) {
      return auth.response;
    }

    const userId = auth.userId;

    const { eventId, mode, ...updates } =
      (await request.json().catch(() => null)) ?? {};
    if (!eventId) {
      return NextResponse.json({ error: "Event ID required" }, { status: 400 });
    }

    const event = await getEvent(eventId);

    // Check if the event belongs to a feed owned by the current user
    if (event && event.feed.userId !== userId) {
      return NextResponse.json({ error: "Event not found" }, { status: 404 });
    }

    const validatedEvent = await validateEvent(event, "GOOGLE");

    if (validatedEvent instanceof NextResponse) {
      return validatedEvent;
    }

    // Update in Google Calendar
    const googleEvent = await updateGoogleEvent(
      validatedEvent.feed.accountId,
      userId,
      validatedEvent.feed.url,
      validatedEvent.externalEventId,
      {
        ...updates,
        mode,
        start: updates.start ? newDate(updates.start) : undefined,
        end: updates.end ? newDate(updates.end) : undefined,
      }
    );

    if (!googleEvent.id) {
      throw new Error("Failed to get event ID from Google Calendar");
    }

    // Get the updated event and its instances
    const { event: updatedEvent, instances } = await getGoogleEvent(
      validatedEvent.feed.accountId,
      userId,
      validatedEvent.feed.url,
      googleEvent.id
    );

    // Create new records in our database
    const records = await writeEventToDatabase(
      validatedEvent.feed.id,
      updatedEvent,
      instances
    );

    return NextResponse.json(records);
  } catch (error) {
    if (error instanceof EventChangeRefusal) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    logger.error(
      "Failed to update Google calendar event:",
      {
        error: error instanceof Error ? error.message : String(error),
      },
      LOG_SOURCE
    );
    if (error instanceof GaxiosError && Number(error.code) === 401) {
      return NextResponse.json(
        { error: "Authentication failed. Please try signing in again." },
        { status: 401 }
      );
    }
    return NextResponse.json(
      { error: "Failed to update event" },
      { status: 500 }
    );
  }
}

// Delete an event
export async function DELETE(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request, LOG_SOURCE);
    if ("response" in auth) {
      return auth.response;
    }

    const userId = auth.userId;

    const { eventId, mode, defer } =
      (await request.json().catch(() => null)) ?? {};
    if (!eventId) {
      return NextResponse.json({ error: "Event ID required" }, { status: 400 });
    }

    const event = await getEvent(eventId);

    // Check if the event belongs to a feed owned by the current user
    if (event && event.feed.userId !== userId) {
      return NextResponse.json({ error: "Event not found" }, { status: 404 });
    }

    const validatedEvent = await validateEvent(event, "GOOGLE");

    if (validatedEvent instanceof NextResponse) {
      return validatedEvent;
    }

    // With an Undo on screen the delete waits; see deferred-delete.
    if (
      defer === true &&
      (await holdProviderDelete(
        validatedEvent,
        mode === "series" ? "series" : "single"
      ))
    ) {
      return NextResponse.json({ success: true, deferred: true });
    }

    // Delete from Google Calendar
    await deleteGoogleEvent(
      validatedEvent.feed.accountId,
      userId,
      validatedEvent.feed.url,
      validatedEvent.externalEventId,
      mode
    );

    // Delete from database using shared function
    await deleteCalendarEvent(validatedEvent.id, mode);

    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error(
      "Failed to delete Google calendar event:",
      {
        error: error instanceof Error ? error.message : String(error),
      },
      LOG_SOURCE
    );
    if (error instanceof GaxiosError && Number(error.code) === 401) {
      return NextResponse.json(
        { error: "Authentication failed. Please try signing in again." },
        { status: 401 }
      );
    }
    return NextResponse.json(
      { error: "Failed to delete event" },
      { status: 500 }
    );
  }
}
