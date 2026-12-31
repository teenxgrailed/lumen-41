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
const BATCH = 200;
const ASK_TIMEOUT_MS = 8_000;

/** States in which the buyer is owed Pro now. */
const LIVE = new Set(["active", "trialing"]);
/** The money went back. A partial refund keeps the plan, as in revocation.ts. */
const RETURNED = new Set(["refunded", "chargedBack", "charged_back"]);

type SubscriptionAnswer = {
  status?: unknown;
  currentPeriodEndDate?: unknown;
  current_period_end_date?: unknown;
  lastTransaction?: { status?: unknown };
  last_transaction?: { status?: unknown };
};

async function askSubscription(id: string): Promise<SubscriptionAnswer> {
  try {
    return await getCreemClient().subscriptions.get(id, {
      timeoutMs: ASK_TIMEOUT_MS,
    });
  } catch (error) {
    // As in `askCreem`: the SDK throws on a shape it does not know.
    const { statusCode, rawValue } = error as {
      statusCode?: number;
      rawValue?: SubscriptionAnswer;
    };
    if (statusCode === 200 && typeof rawValue?.status === "string") {
      return rawValue;
    }
    throw error;
  }
}

/**
 * Worker sweep: a checkout Creem says was paid and no webhook granted. Creem
 * gives up on a webhook after a few hours, so without this the buyer would
 * wait until they opened checkout again.
 *
 * The grant goes through the webhook's own processor, dated before Creem was
 * asked: a webhook that lands later is stale, and one that landed first has
 * left a cursor. Either way it is granted once. The event id carries the day,
 * so a refused grant is tried again the next day.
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

  let granted = false;
  try {
    granted = await grant(checkoutId, userId, checkout, asOf);
  } catch (error) {
    // Paid, and neither the webhook nor this could grant it: the report below
    // must still go out.
    await logger.error(
      "Could not grant a paid checkout",
      {
        checkoutId,
        error: error instanceof Error ? error.message : String(error),
      },
      LOG_SOURCE
    );
  }
  if (granted) return true;

  // Settled outcomes take the row with them; one still here is owed something.
  const open = await prisma.creemCheckoutAttempt.findUnique({
    where: { creemCheckoutId: checkoutId },
    select: { userId: true },
  });
  if (open) await reportPaidNotGranted({ checkoutId, accountId: userId });
  return false;
}

async function grant(
  checkoutId: string,
  userId: string,
  checkout: Record<string, unknown>,
  asOf: Date
): Promise<boolean> {
  // Lifetime has no subscription and its own reconciliation, which ran first.
  const subscriptionId = entityId(checkout.subscription);
  if (!subscriptionId) return false;

  // The checkout stays "completed" after a cancel or a refund; only the
  // subscription says what the buyer holds now.
  const subscription = await askSubscription(subscriptionId);
  const payment = subscription.lastTransaction ?? subscription.last_transaction;
  const returned = RETURNED.has(String(payment?.status));
  if (returned || (subscription.status === "canceled" && !payment)) {
    // Refunded, or a trial that ended before anything was charged.
    await forgetCheckout(checkoutId);
    return false;
  }
  if (!LIVE.has(String(subscription.status))) return false;

  const result = await processCreemBillingEvent({
    id: `checkout-reconcile-${checkoutId}-${asOf.toISOString().slice(0, 10)}`,
    createdAt: asOf.getTime(),
    eventType: "checkout.completed",
    object: {
      ...checkout,
      id: checkoutId,
      subscription: subscriptionId,
      currentPeriodEndDate:
        subscription.currentPeriodEndDate ??
        subscription.current_period_end_date,
      metadata: { referenceId: userId },
    },
  });
  return result.processed;
}
