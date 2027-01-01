import { NextRequest, NextResponse } from "next/server";

import { revokeGoogleConnectionOnDisconnect } from "@/services/account/account-external-access";

import { accountNeedsReconnect } from "@/lib/account-reconnect";
import { authenticateRequest } from "@/lib/auth/api-auth";
import { disableOutlookSubscription } from "@/lib/calendar-webhooks/outlook";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "accounts-route";

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request, LOG_SOURCE);
    if ("response" in auth) {
      return auth.response;
    }

    const userId = auth.userId;

    // Get accounts filtered by the current user's ID
    const accounts = await prisma.connectedAccount.findMany({
      where: {
        userId,
        // Mail's own Google grant is a mailbox, not a calendar account.
        provider: { not: "GOOGLE_MAIL" },
      },
      include: {
        calendars: {
          select: {
            id: true,
            name: true,
            enabled: true,
            error: true,
            lastSync: true,
          },
        },
        TaskProvider: { select: { id: true } },
        mailAccounts: { select: { id: true } },
      },
    });

    // A Google account connected only for Tasks has no calendars: it belongs
    // to the Google Tasks card, and is not a connected Google Calendar. The
    // same goes for an Outlook row that only a mailbox signed in with.
    const calendarAccounts = accounts.filter(
      (account) =>
        account.calendars.length > 0 ||
        ((account.TaskProvider?.length ?? 0) === 0 &&
          (account.mailAccounts?.length ?? 0) === 0)
    );

    return NextResponse.json(
      calendarAccounts.map((account) => ({
        id: account.id,
        provider: account.provider,
        email: account.email,
        // Surface the CalDAV server URL so multiple CalDAV accounts that share a
        // username (now allowed, see #145) are distinguishable in the UI.
        caldavUrl: account.caldavUrl,
        calendars: account.calendars.map(({ id, name }) => ({ id, name })),
        // Every calendar the account syncs failed on its last run: the sign-in
        // was revoked or expired, the one thing a retry cannot fix. A single
        // failing calendar is not enough (that is a calendar problem).
        // An Outlook account with no calendar at all never finished connecting;
        // the worker imports them if the sign-in still works.
        needsReconnect:
          accountNeedsReconnect(account.calendars) ||
          (account.provider === "OUTLOOK" && account.calendars.length === 0),
        // At least one calendar failed its last sync (the text stays server-side).
        syncFailing: account.calendars.some((c) => c.enabled && c.error),
        lastSync:
          account.calendars
            .map((c) => c.lastSync)
            .filter((d): d is Date => d instanceof Date)
            .sort((a, b) => b.getTime() - a.getTime())[0] ?? null,
      }))
    );
  } catch (error) {
    logger.error(
      "Failed to list accounts:",
      {
        error: error instanceof Error ? error.message : String(error),
      },
      LOG_SOURCE
    );
    return NextResponse.json(
      { error: "Failed to list accounts" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request, LOG_SOURCE);
    if ("response" in auth) {
      return auth.response;
    }

    const userId = auth.userId;

    const { accountId } = await request.json();
    if (!accountId) {
      return NextResponse.json(
        { error: "Account ID is required" },
        { status: 400 }
      );
    }

    // Check if the account belongs to the current user
    const account = await prisma.connectedAccount.findUnique({
      where: {
        id: accountId,
        userId,
      },
    });

    if (!account) {
      return NextResponse.json(
        {
          error: "Account not found or you don't have permission to delete it",
        },
        { status: 404 }
      );
    }

    /* Stop push channels and revoke the Google grant while the tokens still
       exist. Best-effort and bounded: a failure is logged and never blocks
       the disconnect. */
    await revokeGoogleConnectionOnDisconnect(userId, accountId, {
      stopWebhooks: true,
    }).catch((error: unknown) => {
      logger.warn(
        "Google revoke threw on disconnect; disconnect continues",
        { error: error instanceof Error ? error.message : String(error) },
        LOG_SOURCE
      );
    });

    if (account.provider === "OUTLOOK") {
      const feeds = await prisma.calendarFeed.findMany({
        where: { accountId, userId },
        select: { id: true },
      });
      // Best-effort, like Google above: a subscription left behind expires.
      await Promise.all(
        feeds.map((feed) =>
          disableOutlookSubscription(feed.id, { timeoutMs: 5_000 }).catch(
            (error: unknown) => {
              logger.warn(
                "Could not stop an Outlook subscription on disconnect",
                {
                  error: error instanceof Error ? error.message : String(error),
                },
                LOG_SOURCE
              );
            }
          )
        )
      );
    }

    // Keep local calendar history recoverable while revoking credentials.
    await prisma.calendarFeed.updateMany({
      where: {
        accountId,
        userId,
      },
      data: { accountId: null, enabled: false },
    });

    // Then delete the account
    await prisma.connectedAccount.delete({
      where: {
        id: accountId,
        userId,
      },
    });

    return NextResponse.json({ success: true, disconnected: true });
  } catch (error) {
    logger.error(
      "Failed to remove account:",
      {
        error: error instanceof Error ? error.message : String(error),
      },
      LOG_SOURCE
    );
    return NextResponse.json(
      { error: "Failed to remove account" },
      { status: 500 }
    );
  }
}
