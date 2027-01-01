import { STALE_FEED_AFTER_MS } from "@/worker/feed-sweep";

import { connectProviderCalendars } from "@/lib/calendar-connect";
import { newDate } from "@/lib/date-utils";
import { canAddCalendar } from "@/lib/entitlements";
import { logger } from "@/lib/logger";
import {
  getOutlookClient,
  listAllOutlookCalendars,
} from "@/lib/outlook-calendar";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "OutlookRepair";
const BATCH = 10;

/**
 * Outlook accounts that signed in and got no calendars: everyone who connected
 * while nothing created them, and a first listing that failed. An account a
 * mailbox signed in with is left alone, since the row does not say whether a
 * calendar was ever asked for. A failed try waits as long as a stale feed.
 */
export async function connectOutlookAccountsWithoutCalendars(): Promise<number> {
  const accounts = await prisma.connectedAccount.findMany({
    where: {
      provider: "OUTLOOK",
      userId: { not: null },
      calendars: { none: {} },
      mailAccounts: { none: {} },
      updatedAt: { lt: newDate(newDate().getTime() - STALE_FEED_AFTER_MS) },
    },
    orderBy: { updatedAt: "asc" },
    take: BATCH,
    select: { id: true, userId: true, email: true },
  });

  let connected = 0;
  for (const account of accounts) {
    const userId = account.userId!;
    try {
      // Stamped first, so one that keeps failing does not hold up the rest.
      await prisma.connectedAccount.update({
        where: { id: account.id },
        data: { updatedAt: newDate() },
      });
      const entitlement = await canAddCalendar(userId, {
        provider: "OUTLOOK",
        email: account.email,
      });
      if (!entitlement.allowed) continue;
      const client = await getOutlookClient(account.id, userId);
      await connectProviderCalendars({
        userId,
        accountId: account.id,
        provider: "OUTLOOK",
        calendars: await listAllOutlookCalendars(client),
      });
      connected += 1;
    } catch (error) {
      await logger.warn(
        "Could not import the calendars of an Outlook account",
        {
          accountId: account.id,
          error: error instanceof Error ? error.message : String(error),
        },
        LOG_SOURCE
      );
    }
  }
  return connected;
}
