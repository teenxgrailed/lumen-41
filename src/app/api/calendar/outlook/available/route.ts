import { NextRequest, NextResponse } from "next/server";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { calendarProviderNeedsReconnect } from "@/lib/calendar-connection-status";
import { logger } from "@/lib/logger";
import { microsoftUnavailableResponse } from "@/lib/microsoft-unavailable-response";
import { listOutlookCalendars } from "@/lib/outlook-calendar";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "OutlookAvailableCalendarsAPI";

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateRequest(req, LOG_SOURCE);
    if ("response" in auth) {
      return auth.response;
    }

    const userId = auth.userId;

    const searchParams = req.nextUrl.searchParams;
    const accountId = searchParams.get("accountId");

    if (!accountId) {
      return NextResponse.json(
        { error: "Account ID is required" },
        { status: 400 }
      );
    }

    // Get the account and ensure it belongs to the current user
    const account = await prisma.connectedAccount.findUnique({
      where: {
        id: accountId,
        userId,
      },
      include: {
        calendars: true,
      },
    });

    if (!account) {
      return NextResponse.json(
        {
          error: "Account not found or you don't have permission to access it",
        },
        { status: 404 }
      );
    }

    if (account.provider !== "OUTLOOK") {
      return NextResponse.json(
        { error: "Invalid account type" },
        { status: 400 }
      );
    }

    const calendars = await listOutlookCalendars(accountId, userId);

    // Only those not connected yet
    const availableCalendars = calendars
      .filter((cal) => !account.calendars.some((f) => f.url === cal.id))
      .map((cal) => ({
        id: cal.id,
        name: cal.name,
        color: cal.color || "#6366F1",
      }));

    return NextResponse.json(availableCalendars);
  } catch (error) {
    const unavailable = microsoftUnavailableResponse(error);
    if (unavailable) return unavailable;
    logger.error(
      "Failed to list available calendars",
      {
        error: error instanceof Error ? error.message : "Unknown error",
      },
      LOG_SOURCE
    );
    if (calendarProviderNeedsReconnect(error)) {
      return NextResponse.json(
        {
          code: "CALENDAR_REAUTHORIZATION_REQUIRED",
          error: "Outlook Calendar needs to be reconnected.",
        },
        { status: 401 }
      );
    }
    return NextResponse.json(
      { error: "Failed to list calendars" },
      { status: 500 }
    );
  }
}
