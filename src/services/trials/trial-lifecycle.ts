import { flagStates } from "@/services/email-lifecycle/people";
import { SubscriptionPlan } from "@prisma/client";

import { addCalendarDays, addMinutes, newDate } from "@/lib/date-utils";
import { EmailService } from "@/lib/email/email-service";
import { resolveCategories } from "@/lib/email/preferences";
import { getTrialEmailTemplate } from "@/lib/email/templates/trial";
import { unsubscribeUrl } from "@/lib/email/unsubscribe";
import { effectiveSubscriptionPlan } from "@/lib/entitlements";
import { operatorPostalAddress } from "@/lib/legal/operator";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

type Milestone = "day11" | "day14";

const LOG_SOURCE = "TrialLifecycle";

const CLAIM_TTL_MINUTES = 15;

/**
 * "Your trial has ended" is news for a few days. Without this limit a sender
 * that was paused or replaced for a while would mail its whole backlog on the
 * first run after it is back.
 */
const ENDED_NEWS_DAYS = 3;

/**
 * Only trials that started on or after this day (`TRIAL_EMAILS_SINCE`,
 * YYYY-MM-DD, UTC) are mailed. Every trial of the past that was never mailed is
 * still unmarked, so without a start day the first run with a postal address
 * would write to all of them at once.
 */
function trialEmailsSince(): Date | null {
  const value = process.env.TRIAL_EMAILS_SINCE?.trim() ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const since = newDate(`${value}T00:00:00.000Z`);
  // "2026-02-31" parses as a day in March: refuse a day that does not exist.
  return !Number.isNaN(since.getTime()) && since.toISOString().startsWith(value)
    ? since
    : null;
}

function payUrl(): string {
  const baseUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.NEXTAUTH_URL?.trim() ||
    "http://localhost:3000";
  const url = new URL("/settings", baseUrl);
  url.hash = "billing";
  return url.toString();
}

async function processMilestone(milestone: Milestone, now: Date, since: Date) {
  const sentField = milestone === "day11" ? "day11SentAt" : "day14SentAt";
  const claimedField =
    milestone === "day11" ? "day11ClaimedAt" : "day14ClaimedAt";
  const staleClaim = addMinutes(now, -CLAIM_TTL_MINUTES);
  let sent = 0;
  while (true) {
    const grants = await prisma.trialGrant.findMany({
      where: {
        userId: { not: null },
        [sentField]: null,
        ...(milestone === "day11"
          ? {
              startedAt: { gte: since, lte: addCalendarDays(now, -11) },
              endsAt: { gt: now },
            }
          : {
              startedAt: { gte: since },
              endsAt: { gt: addCalendarDays(now, -ENDED_NEWS_DAYS), lte: now },
            }),
        OR: [{ [claimedField]: null }, { [claimedField]: { lt: staleClaim } }],
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            emailVerified: true,
            commercialEmailsOptOutAt: true,
            notificationSettings: { select: { emailNotifications: true } },
            emailPreferences: { select: { category: true, enabled: true } },
            subscription: {
              select: {
                plan: true,
                status: true,
                currentPeriodEnd: true,
                provider: true,
              },
            },
          },
        },
      },
      take: 100,
      orderBy: milestone === "day11" ? { startedAt: "asc" } : { endsAt: "asc" },
    });

    /* People on the email programme get their trial mails from it (the
       lifecycle engine), so these are left alone for them. The claim keeps
       them out of this pass without marking anything sent. */
    const programme = await flagStates(
      grants.flatMap((grant) => (grant.user ? [grant.user.id] : []))
    );
    for (const grant of grants) {
      if (grant.user && programme.get(grant.user.id)) {
        await prisma.trialGrant.update({
          where: { id: grant.id },
          data: { [claimedField]: now },
        });
        continue;
      }
      /* The trial mails sell Pro, so they follow the person's choices: the
         one-click unsubscribe, and the email switch in Settings, Notifications
         (a missing settings row is the default, on). */
      if (
        !grant.user?.email ||
        !grant.user.emailVerified ||
        grant.user.commercialEmailsOptOutAt ||
        grant.user.notificationSettings?.emailNotifications === false ||
        !resolveCategories(grant.user.emailPreferences, false).offers
      ) {
        await prisma.trialGrant.update({
          where: { id: grant.id },
          data: { [sentField]: now },
        });
        continue;
      }
      if (
        effectiveSubscriptionPlan(grant.user.subscription, null, now) !==
        SubscriptionPlan.FREE
      ) {
        await prisma.trialGrant.update({
          where: { id: grant.id },
          data: { [sentField]: now },
        });
        continue;
      }
      const claim = await prisma.trialGrant.updateMany({
        where: {
          id: grant.id,
          [sentField]: null,
          OR: [
            { [claimedField]: null },
            { [claimedField]: { lt: staleClaim } },
          ],
        },
        data: { [claimedField]: now },
      });
      if (claim.count !== 1) continue;

      const unsubscribe = unsubscribeUrl(grant.user.id, "product");
      const template = getTrialEmailTemplate({
        milestone,
        payUrl: payUrl(),
        unsubscribeUrl: unsubscribe,
      });
      try {
        await EmailService.sendEmail({
          to: grant.user.email,
          ...template,
          commercial: true,
          unsubscribeUrl: unsubscribe,
        });
      } catch (error) {
        // One rejected address must not block the grants behind it. The claim
        // stays, so this one is tried again after the claim expires.
        logger.error(
          "Trial email failed",
          {
            grantId: grant.id,
            milestone,
            error: error instanceof Error ? error.message : String(error),
          },
          LOG_SOURCE
        );
        continue;
      }
      await prisma.trialGrant.update({
        where: { id: grant.id },
        data: { [sentField]: now },
      });
      sent += 1;
    }

    if (grants.length < 100) break;
  }
  return sent;
}

export async function processTrialLifecycle(now = newDate()) {
  /* Commercial mail carries the operator's postal address. Until it is set
     nothing is claimed or marked sent. */
  if (!operatorPostalAddress()) {
    logger.warn(
      "Trial emails paused: OPERATOR_POSTAL_ADDRESS is not set",
      {},
      LOG_SOURCE
    );
    return { day11: 0, day14: 0 };
  }
  const since = trialEmailsSince();
  if (!since) {
    logger.warn(
      "Trial emails paused: TRIAL_EMAILS_SINCE is not a YYYY-MM-DD day",
      {},
      LOG_SOURCE
    );
    return { day11: 0, day14: 0 };
  }
  const day14 = await processMilestone("day14", now, since);
  const day11 = await processMilestone("day11", now, since);
  return { day11, day14 };
}
