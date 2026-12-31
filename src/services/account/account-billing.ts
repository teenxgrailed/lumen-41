import {
  BillingProvider,
  SubscriptionPlan,
  SubscriptionStatus,
} from "@prisma/client";

import { getCreemClient } from "@/lib/creem/client";
import { reportCancelNotDone } from "@/lib/creem/payment-alerts";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { enqueueBillingCancel } from "@/lib/queue/enqueue";

const LOG_SOURCE = "AccountBilling";
const ENQUEUE_TIMEOUT_MS = 5_000;
/** The owner is told on each of the last tries: one mail may not get out. */
const ALERT_ON_LAST_TRIES = 3;

/** Creem no longer has the subscription, or it has already ended. */
function isAlreadyGone(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { statusCode, body } = error as {
    statusCode?: unknown;
    body?: unknown;
  };
  if (statusCode === 404) return true;
  return (
    (statusCode === 400 || statusCode === 409 || statusCode === 422) &&
    typeof body === "string" &&
    /already[^"]{0,40}(cancel|expire|ended)|(cancel|expire)[^"]{0,20}already/i.test(
      body
    )
  );
}

/** Done when Creem confirms, or no longer has the subscription. */
async function cancelAtCreem(creemSubscriptionId: string): Promise<void> {
  try {
    await getCreemClient().subscriptions.cancel(creemSubscriptionId, {
      mode: "immediate",
    });
  } catch (error) {
    if (!isAlreadyGone(error)) throw error;
  }
}

/** False when the queue refused the job or did not answer in time. */
async function handToWorker(creemSubscriptionId: string): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // ioredis queues commands while Redis is down instead of failing them.
    const job = await Promise.race([
      enqueueBillingCancel(creemSubscriptionId),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ENQUEUE_TIMEOUT_MS);
      }),
    ]);
    return Boolean(job);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Cancels, or hands the cancel to the worker. The account's rows are about to
 * go and the subscription id with them, so a cancel Creem did not confirm is
 * kept as a job of its own; when that is not possible the owner is told.
 * The log line names no account: lines that do are erased with it.
 */
async function cancelNowOrLater(creemSubscriptionId: string): Promise<boolean> {
  try {
    await cancelAtCreem(creemSubscriptionId);
    return true;
  } catch (error) {
    await logger.error(
      "Billing cancel failed during account deletion; the worker retries it",
      {
        creemSubscriptionId,
        error: error instanceof Error ? error.message : String(error),
      },
      LOG_SOURCE
    );
    if (!(await handToWorker(creemSubscriptionId))) {
      await reportCancelNotDone(creemSubscriptionId);
    }
    return false;
  }
}

/** The worker's retry of a cancel an account deletion could not finish. */
export async function retryBillingCancel(
  creemSubscriptionId: string,
  triesLeft: number
): Promise<void> {
  try {
    await cancelAtCreem(creemSubscriptionId);
  } catch (error) {
    if (triesLeft < ALERT_ON_LAST_TRIES) {
      await reportCancelNotDone(creemSubscriptionId);
    }
    throw error;
  }
}

export async function cancelRecurringBillingForDeletion(
  userId: string
): Promise<void> {
  const subscription = await prisma.subscription.findUnique({
    where: { userId },
    select: {
      creemSubscriptionId: true,
      plan: true,
      status: true,
      provider: true,
      appleOriginalTransactionId: true,
      pendingCreemCancelId: true,
    },
  });
  if (subscription?.provider === BillingProvider.APPLE) {
    // An App Store subscription cannot be cancelled by the seller: the buyer
    // cancels it in iOS Settings. Never send its row to Creem; record that it
    // was left running so support can tell the person if they write in.
    if (
      subscription.plan === SubscriptionPlan.PRO &&
      subscription.status !== SubscriptionStatus.CANCELED
    ) {
      await logger.info(
        "Account deletion left an App Store subscription to the buyer",
        {
          userId,
          appleOriginalTransactionId: subscription.appleOriginalTransactionId,
        },
        LOG_SOURCE
      );
    }
    if (subscription.pendingCreemCancelId) {
      await cancelNowOrLater(subscription.pendingCreemCancelId);
    }
    return;
  }
  // A Creem Pro that a Lifetime purchase replaced and Creem has not yet
  // confirmed cancelled: the row is Lifetime, so the Pro branch below skips
  // it, and the marker disappears with the row.
  if (subscription?.pendingCreemCancelId) {
    await cancelNowOrLater(subscription.pendingCreemCancelId);
  }
  if (
    !subscription?.creemSubscriptionId ||
    subscription.plan !== SubscriptionPlan.PRO ||
    subscription.status === SubscriptionStatus.CANCELED
  ) {
    return;
  }

  if (!(await cancelNowOrLater(subscription.creemSubscriptionId))) return;
  await prisma.subscription.updateMany({
    where: {
      userId,
      creemSubscriptionId: subscription.creemSubscriptionId,
    },
    data: {
      status: SubscriptionStatus.CANCELED,
      cancelAtPeriodEnd: false,
    },
  });
}
