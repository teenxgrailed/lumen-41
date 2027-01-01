/**
 * Alerts about money that a person has to look at. They carry the account id
 * and the Creem checkout id, nothing about who the buyer is, and reach
 * hello@needt.app while NEEDT_ALERT_EMAIL is unset.
 */
import { raiseOperationsAlert } from "@/services/operations/alerts";

import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import type { PaymentAlert } from "@/lib/sentry/payment-alert";

const LOG_SOURCE = "CreemPaymentAlerts";

/** Where these alerts, and only these, go without NEEDT_ALERT_EMAIL. */
export const FALLBACK_RECIPIENT = "hello@needt.app";

/** A claim older than this is taken again: its sender may have crashed. */
const CLAIM_MS = 24 * 60 * 60 * 1000;

type Payment = { checkoutId: string; accountId: string | null };

/**
 * One mail per checkout a day, claimed on the remembered row when there is
 * one. Never throws: the request or webhook that noticed still has to answer.
 */
async function alertAboutPayment(
  key: PaymentAlert,
  headline: string,
  paid: Payment
) {
  const where = { creemCheckoutId: paid.checkoutId };
  try {
    const row = await prisma.creemCheckoutAttempt.findUnique({
      where,
      select: { userId: true },
    });
    if (row) {
      const now = newDate();
      const claim = await prisma.creemCheckoutAttempt.updateMany({
        where: {
          ...where,
          OR: [
            { alertedAt: null },
            { alertedAt: { lt: newDate(now.getTime() - CLAIM_MS) } },
          ],
        },
        data: { alertedAt: now },
      });
      if (claim.count === 0) return;
    }
    const accountId = row?.userId ?? paid.accountId ?? "unknown";
    const message = `${headline} Account ${accountId}, Creem checkout ${paid.checkoutId}.`;
    // The database logger stores nothing at log level "none" (the default), so
    // this line also goes to the container output.
    console.error(message);
    void logger.error(
      headline,
      { accountId, checkoutId: paid.checkoutId },
      LOG_SOURCE
    );
    const delivered = await raiseOperationsAlert(
      `${key}:${paid.checkoutId}`,
      "critical",
      message,
      { fallbackTo: FALLBACK_RECIPIENT, requireDelivery: true, payment: key }
    );
    // Give the claim back so the buyer's next checkout attempt sends it. A
    // redelivered webhook does not: the route answers 200 to a refusal, and an
    // event that already has a receipt is only a replay.
    if (!delivered && row) {
      await prisma.creemCheckoutAttempt.updateMany({
        where,
        data: { alertedAt: null },
      });
    }
  } catch {
    console.error(
      `Could not raise a payment alert. Creem checkout ${paid.checkoutId}.`
    );
  }
}

export function reportPaidNotGranted(paid: Payment) {
  return alertAboutPayment(
    "paid-not-granted",
    "Paid but no plan granted.",
    paid
  );
}

/** Nothing is cancelled here: a person decides what happens to the money. */
export function reportProOnLifetime(paid: Payment) {
  return alertAboutPayment(
    "pro-on-lifetime",
    "Paid for Pro on a Lifetime account, and it renews.",
    paid
  );
}

/** A paid Pro was granted by the worker's own check, not by Creem's webhook. */
export async function reportWebhookMissed() {
  await raiseOperationsAlert(
    "creem-webhook-missed",
    "critical",
    "A paid checkout was granted by the worker: Creem's webhook had not got through after 10 minutes. Check the webhook deliveries in Creem.",
    { fallbackTo: FALLBACK_RECIPIENT, payment: "webhook-failed" }
  ).catch(() => undefined);
}

/**
 * While Creem cannot report a saved checkout the account is sold nothing, so a
 * person has to hear of it. One key for all: an outage is one alert, not one
 * per account.
 */
export async function reportCheckoutUnchecked(checkout: {
  checkoutId: string;
  accountId: string;
}) {
  await raiseOperationsAlert(
    "checkout-unchecked",
    "critical",
    `Creem cannot report a checkout, so no new one is sold. Account ${checkout.accountId}, Creem checkout ${checkout.checkoutId}.`,
    { fallbackTo: FALLBACK_RECIPIENT, payment: "checkout-unchecked" }
  );
}

/**
 * A deleted account's subscription that Creem has not cancelled: it goes on
 * charging, and nothing here names it any more. A person cancels it at Creem.
 */
export async function reportCancelNotDone(creemSubscriptionId: string) {
  const message = `A deleted account's subscription is not cancelled and still renews. Cancel it at Creem: ${creemSubscriptionId}.`;
  // As above: this line also goes to the container output.
  console.error(message);
  await raiseOperationsAlert(
    `cancel-not-done:${creemSubscriptionId}`,
    "critical",
    message,
    { fallbackTo: FALLBACK_RECIPIENT, payment: "cancel-not-done" }
  ).catch(() => undefined);
}
