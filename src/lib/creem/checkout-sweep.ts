import {
  alreadyGranted,
  askCreem,
  entityId,
  forgetCheckout,
} from "@/lib/creem/checkout-attempts";
import { getCreemClient } from "@/lib/creem/client";
import {
  reportPaidNotGranted,
  reportWebhookMissed,
} from "@/lib/creem/payment-alerts";
import { processCreemBillingEvent } from "@/lib/creem/webhook-processor";
import { addDays, addMinutes, newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "CreemCheckoutSweep";

/** The webhook normally lands within seconds; give it this long first. */
const SETTLE_MINUTES = 10;
/** An abandoned checkout is not asked about forever. */
const WINDOW_DAYS = 7;
const BATCH = 50;

/** States in which the buyer is owed Pro now. */
const LIVE = new Set(["active", "trialing"]);

/**
 * Worker sweep: a checkout Creem says was paid and no webhook granted. Creem
 * gives up on a webhook after a few hours, so without this the buyer would
 * wait until they opened checkout again.
 *
 * The grant goes through the webhook's own processor under a fixed event id,
 * dated before Creem was asked: a webhook that lands later is stale, and one
 * that landed first has left a cursor. Either way it is granted once.
 * Anything that cannot be granted here is told to the owner.
 */
export async function sweepPaidCheckouts(): Promise<number> {
  const now = newDate();
  const attempts = await prisma.creemCheckoutAttempt.findMany({
    where: {
      createdAt: {
        lte: addMinutes(now, -SETTLE_MINUTES),
        gte: addDays(now, -WINDOW_DAYS),
      },
    },
    orderBy: { createdAt: "desc" },
    take: BATCH,
  });

  let granted = 0;
  for (const attempt of attempts) {
    try {
      if (await settle(attempt)) granted += 1;
    } catch (error) {
      await logger.warn(
        "Could not check a checkout with Creem",
        {
          checkoutId: attempt.creemCheckoutId,
          error: error instanceof Error ? error.message : String(error),
        },
        LOG_SOURCE
      );
    }
  }
  if (granted > 0) await reportWebhookMissed();
  return granted;
}

async function settle({
  creemCheckoutId: checkoutId,
  userId,
}: {
  creemCheckoutId: string;
  userId: string;
}): Promise<boolean> {
  const asOf = newDate();
  const checkout = await askCreem(checkoutId);
  if (!checkout || checkout.status === "expired") {
    await forgetCheckout(checkoutId);
    return false;
  }
  if (checkout.status !== "completed") return false;
  if (await alreadyGranted(userId, checkout.subscription)) {
    await forgetCheckout(checkoutId);
    return false;
  }

  // Lifetime has no subscription and its own reconciliation, which ran first.
  const subscriptionId = entityId(checkout.subscription);
  if (subscriptionId) {
    // The checkout stays "completed" after a cancel; only the subscription
    // says whether it is still live.
    const subscription =
      await getCreemClient().subscriptions.get(subscriptionId);
    if (LIVE.has(subscription.status)) {
      const result = await processCreemBillingEvent({
        id: `checkout-reconcile-${checkoutId}`,
        createdAt: asOf.getTime(),
        eventType: "checkout.completed",
        object: {
          ...checkout,
          id: checkoutId,
          subscription: subscriptionId,
          currentPeriodEndDate: subscription.currentPeriodEndDate,
          metadata: { referenceId: userId },
        },
      });
      if (result.processed) return true;
    }
  }

  // Settled outcomes take the row with them; one still here is owed something.
  const open = await prisma.creemCheckoutAttempt.findUnique({
    where: { creemCheckoutId: checkoutId },
    select: { userId: true },
  });
  if (open) await reportPaidNotGranted({ checkoutId, accountId: userId });
  return false;
}
