import { v4 as uuidv4 } from "uuid";

import { recordActivation } from "@/lib/activation-events";
import { getCalendarFeedForSync } from "@/lib/calendar-db";
import { registerCalendarWebhookBestEffort } from "@/lib/calendar-webhooks/register";
import { syncGoogleCalendar } from "@/lib/google-sync";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { enqueueCalendarSync, isQueueConfigured } from "@/lib/queue/enqueue";

const LOG_SOURCE = "CalendarConnect";

/** A calendar as the provider lists it. */
export interface ProviderCalendar {
  id: string;
  name: string;
  color?: string;
}

const PROVIDER_NAMES = { GOOGLE: "Google", OUTLOOK: "Outlook" } as const;
type Provider = keyof typeof PROVIDER_NAMES;

/**
 * Webhooks only fire on changes, so a freshly connected calendar stayed empty.
 * Queue a full sync per feed; without Redis run them in the background so the
 * redirect is not held up. Failures are logged and the stale-feed sweep retries.
 */
async function startFirstSyncs(feedIds: string[], provider: Provider) {
  const name = PROVIDER_NAMES[provider];
  await Promise.all(
    feedIds.map(async (feedId) => {
      const failed = (message: string) => (error: unknown) =>
        logger.error(
          message,
          {
            feedId,
            error: error instanceof Error ? error.message : String(error),
          },
          LOG_SOURCE
        );
      try {
        if (isQueueConfigured()) {
          await enqueueCalendarSync(feedId);
          return;
        }
        if (provider === "GOOGLE") {
          const feed = await prisma.calendarFeed.findUnique({
            where: { id: feedId },
          });
          if (!feed) return;
          void syncGoogleCalendar(feed, { forceFullSync: true }).catch(
            failed(`First sync of a ${name} calendar failed`)
          );
          return;
        }
        const feed = await getCalendarFeedForSync(feedId);
        if (!feed?.account || !feed.userId || !feed.url) return;
        const { syncFeedByType } = await import("@/worker/feed-sync");
        void syncFeedByType({
          ...feed,
          userId: feed.userId,
          url: feed.url,
          account: feed.account,
        }).catch(failed(`First sync of an ${name} calendar failed`));
      } catch (error) {
        await failed(`Could not start the first sync of a ${name} calendar`)(
          error
        );
      }
    })
  );
}

/**
 * What connecting an account does with its calendar list, for every provider:
 * one enabled feed per calendar (a reconnect reuses the feed it has, as the
 * person left it), push notifications, and the first import.
 */
export async function connectProviderCalendars({
  userId,
  accountId,
  provider,
  calendars,
}: {
  userId: string;
  accountId: string;
  provider: Provider;
  calendars: readonly ProviderCalendar[];
}): Promise<string[]> {
  const feedIds: string[] = [];

  for (const calendar of calendars) {
    const existingFeed = await prisma.calendarFeed.findFirst({
      where: { type: provider, url: calendar.id, accountId, userId },
    });
    const feed =
      existingFeed ??
      (await prisma.calendarFeed.create({
        data: {
          id: uuidv4(),
          name: calendar.name,
          url: calendar.id,
          type: provider,
          color: calendar.color,
          accountId,
          userId,
        },
      }));
    /* Also on re-auth (the feed already exists): the event is once-keyed
       per account, so a repeat is a no-op and a reconnect still counts. */
    recordActivation("calendar_connected", userId, {
      provider: provider === "GOOGLE" ? "google" : "outlook",
    });
    feedIds.push(feed.id);
  }

  await Promise.all(
    feedIds.map((feedId) => registerCalendarWebhookBestEffort(feedId, provider))
  );
  await startFirstSyncs(feedIds, provider);

  return feedIds;
}
