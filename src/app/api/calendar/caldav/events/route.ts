import { NextRequest, NextResponse } from "next/server";

import { holdProviderDelete } from "@/services/calendar/deferred-delete";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { CalDAVCalendarService } from "@/lib/caldav-calendar";
import { IcsRefusal } from "@/lib/caldav-ics-patch";
import { getEvent, validateEvent } from "@/lib/calendar-db";
import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "CalDAVEventsAPI";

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

    logger.info(
      "Creating new CalDAV event",
      {
        feedId,
        title: eventData.title,
        start: new Date(eventData.start).toISOString(),
      },
      LOG_SOURCE
    );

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

    if (!feed || feed.type !== "CALDAV" || !feed.accountId) {
      logger.error(
        "Invalid calendar feed for CalDAV event creation",
        { feedId },
        LOG_SOURCE
      );
      return NextResponse.json(
        { error: "Invalid calendar feed" },
        { status: 400 }
      );
    }

    // Get the calendar URL (path)
    const calendarPath = feed.url;
    if (!calendarPath) {
      logger.error(
        "Missing calendar path for CalDAV event creation",
        { feedId },
        LOG_SOURCE
      );
      return NextResponse.json(
        { error: "Missing calendar path" },
        { status: 400 }
      );
    }

    // Check if account exists
    if (!feed.account) {
      logger.error(
        "Missing account for CalDAV event creation",
        { feedId },
        LOG_SOURCE
      );
      return NextResponse.json({ error: "Missing account" }, { status: 400 });
    }

    // Create CalDAV service
    const caldavService = new CalDAVCalendarService(feed.account);

    // Create event in CalDAV calendar
    const createdEvent = await caldavService.createEvent(
      calendarPath,
      {
        title: eventData.title,
        description: eventData.description,
        location: eventData.location,
        start: newDate(eventData.start),
        end: newDate(eventData.end),
        allDay: eventData.allDay,
        isRecurring: eventData.isRecurring,
        recurrenceRule: eventData.recurrenceRule,
      },
      userId
    );

    logger.info(
      "Successfully created CalDAV event",
      {
        eventId: createdEvent.id,
        feedId,
      },
      LOG_SOURCE
    );

    return NextResponse.json(createdEvent);
  } catch (error) {
    logger.error(
      "Failed to create CalDAV event",
      {
        error: error instanceof Error ? error.message : "Unknown error",
        stack: error instanceof Error ? error.stack || null : null,
      },
      LOG_SOURCE
    );
    return NextResponse.json(
      {
        error: "Failed to create event",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}

// Update an existing event
export async function PUT(request: NextRequest) {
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
    const { eventId, mode, ...updates } = body;
    if (mode !== undefined && mode !== "single" && mode !== "series") {
      return NextResponse.json(
        { error: "Invalid update mode" },
        { status: 400 }
      );
    }

    logger.info(
      "Updating CalDAV event",
      {
        eventId,
        mode,
        updates: JSON.stringify(updates),
      },
      LOG_SOURCE
    );

    // Get the event from the database
    const event = await getEvent(eventId);
    if (!event) {
      return NextResponse.json({ error: "Event not found" }, { status: 404 });
    }

    // Check if the event belongs to a feed owned by the current user
    if (event.feed.userId !== userId) {
      return NextResponse.json({ error: "Event not found" }, { status: 404 });
    }

    const validatedEvent = await validateEvent(event, "CALDAV");

    if (validatedEvent instanceof NextResponse) {
      return validatedEvent;
    }

    // Get the calendar path
    const calendarPath =
      validatedEvent.feed.url || validatedEvent.feed.caldavPath;
    if (!calendarPath) {
      return NextResponse.json(
        { error: "No CalDAV calendar path found" },
        { status: 400 }
      );
    }

    // Get the account
    const account = await prisma.connectedAccount.findUnique({
      where: {
        id: validatedEvent.feed.accountId,
        userId,
      },
    });

    if (!account) {
      logger.error(
        "Account not found for CalDAV event update",
        { eventId },
        LOG_SOURCE
      );
      return NextResponse.json({ error: "Account not found" }, { status: 400 });
    }

    // Create CalDAV service
    const caldavService = new CalDAVCalendarService(account);

    // Update the event in CalDAV
    const updatedEvent = await caldavService.updateEvent(
      event,
      calendarPath,
      validatedEvent.externalEventId,
      // Only what the request names: the rest stays as the server has it.
      {
        title: updates.title || undefined,
        description: updates.description ?? undefined,
        location: updates.location ?? undefined,
        start: updates.start ? newDate(updates.start) : undefined,
        end: updates.end ? newDate(updates.end) : undefined,
        allDay: updates.allDay ?? undefined,
        recurrenceRule:
          updates.isRecurring === false
            ? ""
            : (updates.recurrenceRule ?? undefined),
      },
      mode ?? "series",
      userId
    );

    logger.info(
      "Successfully updated CalDAV event",
      {
        eventId,
      },
      LOG_SOURCE
    );

    return NextResponse.json(updatedEvent);
  } catch (error) {
    if (error instanceof IcsRefusal) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    logger.error(
      "Failed to update CalDAV event",
      {
        error: error instanceof Error ? error.message : "Unknown error",
        stack: error instanceof Error ? error.stack || null : null,
      },
      LOG_SOURCE
    );
    return NextResponse.json(
      {
        error: "Failed to update event",
        details: error instanceof Error ? error.message : "Unknown error",
      },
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

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const { eventId, mode, defer } = body;
    if (mode !== undefined && mode !== "single" && mode !== "series") {
      return NextResponse.json(
        { error: "Invalid delete mode" },
        { status: 400 }
      );
    }

    logger.info(
      "Deleting CalDAV event",
      {
        eventId,
        mode,
      },
      LOG_SOURCE
    );

    // Get the event from the database
    const event = await getEvent(eventId);
    if (!event) {
      return NextResponse.json({ error: "Event not found" }, { status: 404 });
    }

    // Check if the event belongs to a feed owned by the current user
    if (event.feed.userId !== userId) {
      return NextResponse.json({ error: "Event not found" }, { status: 404 });
    }

    const validatedEvent = await validateEvent(event, "CALDAV");

    if (validatedEvent instanceof NextResponse) {
      return validatedEvent;
    }

    // With an Undo on screen the delete waits; see deferred-delete.
    if (
      defer === true &&
      (await holdProviderDelete(validatedEvent, mode || "single"))
    ) {
      return NextResponse.json({ success: true, deferred: true });
    }

    // Get the calendar path
    const calendarPath =
      validatedEvent.feed.url || validatedEvent.feed.caldavPath;
    if (!calendarPath) {
      return NextResponse.json(
        { error: "No CalDAV calendar path found" },
        { status: 400 }
      );
    }

    // Get the account
    const account = await prisma.connectedAccount.findUnique({
      where: {
        id: validatedEvent.feed.accountId,
        userId,
      },
    });

    if (!account) {
      logger.error(
        "Account not found for CalDAV event deletion",
        { eventId },
        LOG_SOURCE
      );
      return NextResponse.json({ error: "Account not found" }, { status: 400 });
    }

    // Create CalDAV service
    const caldavService = new CalDAVCalendarService(account);

    // Delete the event from CalDAV
    await caldavService.deleteEvent(
      event,
      calendarPath,
      validatedEvent.externalEventId,
      mode || "single",
      userId
    );

    logger.info(
      "Successfully deleted CalDAV event",
      {
        eventId,
      },
      LOG_SOURCE
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error(
      "Failed to delete CalDAV event",
      {
        error: error instanceof Error ? error.message : "Unknown error",
        stack: error instanceof Error ? error.stack || null : null,
      },
      LOG_SOURCE
    );
    return NextResponse.json(
      {
        error: "Failed to delete event",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
