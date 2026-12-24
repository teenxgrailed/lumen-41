/**
 * The checkouts an account opened and has not been granted yet. Between paying
 * and the webhook landing the account still reads as unpaid (Back from the
 * success page reaches the card step again), so a new checkout is only sold
 * after Creem has said the earlier ones were not paid. Only Creem's checkout
 * status decides: "pending" (closed without paying) never blocks a retry.
 *
 * A row leaves when Creem says expired or knows no such checkout, when the
 * checkout is granted, and when its money goes back (revocation.ts).
 */
import { raiseOperationsAlert } from "@/services/operations/alerts";

import { getCreemClient } from "@/lib/creem/client";
import { reportPaidNotGranted } from "@/lib/creem/paid-not-granted";
import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "CreemCheckoutAttempts";

const ASK_TIMEOUT_MS = 8_000;
const ASKED_AT_ONCE = 10;
/** Still not granted this long after the checkout opened: tell the owner. */
const ALERT_AFTER_MS = 10 * 60 * 1000;

export type EarlierCheckout =
  | { outcome: "paid" }
  /** `checkoutUrl` is set only when it sells the product now asked for. */
  | { outcome: "processing"; checkoutUrl: string | null }
  /** Creem could not report one, so it may have been paid. */
  | { outcome: "unchecked" }
  | null;

type Answer = { status: string; subscription?: unknown; product?: unknown };

export async function rememberCheckout(
  userId: string,
  checkout: { id: string; checkoutUrl: string }
) {
  await prisma.creemCheckoutAttempt.upsert({
    where: { creemCheckoutId: checkout.id },
    create: {
      creemCheckoutId: checkout.id,
      userId,
      checkoutUrl: checkout.checkoutUrl,
    },
    update: {},
  });
}

/** Never throws: a row left behind is settled by the next `earlierCheckout`. */
async function forgetCheckout(creemCheckoutId: string) {
  try {
    await prisma.creemCheckoutAttempt.deleteMany({
      where: { creemCheckoutId },
    });
  } catch (error) {
    logger.warn(
      "Could not forget a settled checkout",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
  }
}

function entityId(value: unknown): string | null {
  if (typeof value === "string") return value;
  return (value as { id?: string } | undefined)?.id ?? null;
}

/** A granted subscription leaves a cursor, whichever webhook event granted it. */
async function alreadyGranted(userId: string, subscription: unknown) {
  const id = entityId(subscription);
  if (!id) return false;
  return Boolean(
    await prisma.creemSubscriptionCursor.findUnique({
      where: {
        userId_creemSubscriptionId: { userId, creemSubscriptionId: id },
      },
    })
  );
}

const STATUSES = ["pending", "processing", "completed", "expired"];

const isAnswer = (value: unknown): value is Answer =>
  STATUSES.includes((value as Answer | undefined)?.status ?? "");

/** Null when Creem knows no such checkout; throws when it cannot say. */
async function askCreem(checkoutId: string): Promise<Answer | null> {
  try {
    return await getCreemClient().checkouts.retrieve(checkoutId, {
      timeoutMs: ASK_TIMEOUT_MS,
    });
  } catch (error) {
    const { statusCode, rawValue } = error as {
      statusCode?: number;
      rawValue?: unknown;
    };
    // No such checkout under this key, or an id Creem rejects: not a payment.
    if (statusCode === 404 || statusCode === 400) return null;
    // The SDK throws on a shape it does not know; the status is still Creem's.
    if (statusCode === 200 && isAnswer(rawValue)) return rawValue;
    throw error;
  }
}

export async function earlierCheckout(
  userId: string,
  productId: string
): Promise<EarlierCheckout> {
  // Every row: a paid one must not hide behind newer unpaid ones.
  const attempts = await prisma.creemCheckoutAttempt.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  let paid = false;
  let unchecked = false;
  let processing = false;
  let sameProductUrl: string | null = null;

  const settle = async (attempt: (typeof attempts)[number]) => {
    const checkoutId = attempt.creemCheckoutId;
    let checkout: Answer | null;
    try {
      checkout = await askCreem(checkoutId);
    } catch (error) {
      unchecked = true;
      void logger.error(
        "Could not ask Creem about an earlier checkout",
        {
          accountId: userId,
          checkoutId,
          error: error instanceof Error ? error.message : String(error),
        },
        LOG_SOURCE
      );
      // Not awaited, here and below: Redis queues commands while it is down,
      // and the person's answer must not wait for an alert.
      void raiseOperationsAlert(
        `checkout-unchecked:${checkoutId}`,
        "warning",
        `Creem cannot report a checkout, so no new one is sold. Account ${userId}, Creem checkout ${checkoutId}.`
      );
      return;
    }

    if (!checkout || checkout.status === "expired") {
      await forgetCheckout(checkoutId);
    } else if (checkout.status === "completed") {
      if (await alreadyGranted(userId, checkout.subscription)) {
        await forgetCheckout(checkoutId);
        return;
      }
      paid = true;
      const age = newDate().getTime() - attempt.createdAt.getTime();
      if (age > ALERT_AFTER_MS) {
        void reportPaidNotGranted({ checkoutId, accountId: userId });
      }
    } else if (checkout.status === "processing") {
      processing = true;
      if (entityId(checkout.product) === productId) {
        sameProductUrl ??= attempt.checkoutUrl;
      }
    }
  };

  for (let at = 0; at < attempts.length; at += ASKED_AT_ONCE) {
    await Promise.all(attempts.slice(at, at + ASKED_AT_ONCE).map(settle));
  }

  if (paid) return { outcome: "paid" };
  if (processing) {
    return { outcome: "processing", checkoutUrl: sameProductUrl };
  }
  return unchecked ? { outcome: "unchecked" } : null;
}
