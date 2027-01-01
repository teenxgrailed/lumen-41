import { NextRequest, NextResponse } from "next/server";

import { recordActivation } from "@/lib/activation-events";
import { authenticateRequest } from "@/lib/auth/api-auth";
import { registerCalendarWebhookBestEffort } from "@/lib/calendar-webhooks/register";
import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { microsoftUnavailableResponse } from "@/lib/microsoft-unavailable-response";
import { getOutlookClient } from "@/lib/outlook-calendar";
import { syncOutlookCalendar } from "@/lib/outlook-sync";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "OutlookCalendarSyncAPI";

export async function GET() {
  return NextResponse.json(
    { error: "Method not allowed. Use POST to sync calendars." },
    { status: 405 }
  );
}

// Shared sync function

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateRequest(req, LOG_SOURCE);
    if ("response" in auth) {
      return auth.response;
    }

    const userId = auth.userId;

    const body = (await req.json().catch(() => null)) ?? {};
    const { accountId, calendarId, name, color } = body;

    if (!accountId || !calendarId) {
      return NextResponse.json(
        { error: "Account ID and Calendar ID are required" },
        { status: 400 }
      );
    }

    // Get the account and ensure it belongs to the current user
    const account = await prisma.connectedAccount.findUnique({
      where: {
        id: accountId,
        userId,
      },
    });

    if (!account || account.provider !== "OUTLOOK") {
      return NextResponse.json(
        { error: "Invalid Outlook account" },
        { status: 400 }
      );
    }

    // Check if calendar already exists
    const existingFeed = await prisma.calendarFeed.findFirst({
      where: {
        type: "OUTLOOK",
        url: calendarId,
        accountId,
        userId,
      },
    });

    if (existingFeed) {
      return NextResponse.json(existingFeed);
    }

    // Create calendar feed
    const feed = await prisma.calendarFeed.create({
      data: {
        name,
        type: "OUTLOOK",
        url: calendarId,
        color: color || "#6366F1",
        enabled: true,
        accountId: account.id,
        userId,
      },
    });

    recordActivation("calendar_connected", userId, { provider: "outlook" });

    // Sync events for this calendar
    const client = await getOutlookClient(accountId, userId);
    // Before syncing, check and cast the URL
    if (!feed.url) {
      return NextResponse.json(
        { error: "Calendar URL is required" },
        { status: 400 }
      );
    }
    const { nextSyncToken } = await syncOutlookCalendar(
      client,
      { id: feed.id, url: feed.url as string },
      null
    );
    await prisma.calendarFeed.update({
      where: { id: feed.id },
      data: {
        lastSync: newDate(),
        syncToken: nextSyncToken,
        error: null,
      },
    });
    await registerCalendarWebhookBestEffort(feed.id, "OUTLOOK");

    return NextResponse.json(feed);
  } catch (error) {
    const unavailable = microsoftUnavailableResponse(error);
    if (unavailable) return unavailable;
    logger.error(
      "Failed to add Outlook calendar",
      {
        error: error instanceof Error ? error.message : "Unknown error",
      },
      LOG_SOURCE
    );
    return NextResponse.json(
      { error: "Failed to add calendar" },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const auth = await authenticateRequest(req, LOG_SOURCE);
    if ("response" in auth) {
      return auth.response;
    }

    const userId = auth.userId;

    const body = (await req.json().catch(() => null)) ?? {};
    const { feedId } = body;

    if (!feedId) {
      return NextResponse.json(
        { error: "Feed ID is required" },
        { status: 400 }
      );
    }

    // Get the feed and ensure it belongs to the current user
    const feed = await prisma.calendarFeed.findUnique({
      where: {
        id: feedId,
        userId,
      },
      include: { account: true },
    });

    if (!feed || !feed.account) {
      return NextResponse.json({ error: "Feed not found" }, { status: 404 });
    }

    logger.error(
      "Starting Outlook calendar sync",
      {
        feedId: String(feedId),
        timestamp: newDate().toISOString(),
      },
      LOG_SOURCE
    );

    // Get events from Outlook
    const client = await getOutlookClient(feed.account.id, userId);
    if (!feed.url) {
      return NextResponse.json(
        { error: "Calendar URL is required" },
        { status: 400 }
      );
    }
    const { processedEventIds, nextSyncToken } = await syncOutlookCalendar(
      client,
      { id: feed.id, url: feed.url as string },
      feed.syncToken
    );

    // Update the feed's sync token
    if (nextSyncToken) {
      await prisma.calendarFeed.update({
        where: { id: feed.id, userId },
        data: {
          syncToken: nextSyncToken,
        },
      });
    }

    // Update the feed's sync status
    await prisma.calendarFeed.update({
      where: { id: feed.id, userId },
      data: {
        lastSync: newDate(),
        error: null,
      },
    });

    logger.debug(
      "Completed Outlook calendar sync",
      {
        feedId: String(feedId),
        processedEvents: String(processedEventIds.size),
      },
      LOG_SOURCE
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    const unavailable = microsoftUnavailableResponse(error);
    if (unavailable) return unavailable;
    logger.error(
      "Failed to sync Outlook calendar",
      {
        error: error instanceof Error ? error.message : "Unknown error",
      },
      LOG_SOURCE
    );
    return NextResponse.json(
      { error: "Failed to sync calendar" },
      { status: 500 }
    );
  }
}
