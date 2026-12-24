/**
 * Money taken, nothing granted: a person has to look. One alert per checkout,
 * claimed on the remembered row, carrying the two ids and nothing about who
 * the buyer is.
 */
import { raiseOperationsAlert } from "@/services/operations/alerts";

import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "CreemPaidNotGranted";

/** Where this alert, and only this one, goes while NEEDT_ALERT_EMAIL is unset. */
const FALLBACK_RECIPIENT = "hello@needt.app";

/** Never throws: the request or webhook that noticed still has to answer. */
export async function reportPaidNotGranted(paid: {
  checkoutId: string;
  accountId: string | null;
}) {
  const where = { creemCheckoutId: paid.checkoutId };
  try {
    const row = await prisma.creemCheckoutAttempt.findUnique({
      where,
      select: { userId: true },
    });
    if (row) {
      const claim = await prisma.creemCheckoutAttempt.updateMany({
        where: { ...where, alertedAt: null },
        data: { alertedAt: newDate() },
      });
      if (claim.count === 0) return;
    }
    const accountId = row?.userId ?? paid.accountId ?? "unknown";
    const message = `Paid but no plan granted. Account ${accountId}, Creem checkout ${paid.checkoutId}.`;
    // The database logger stores nothing at log level "none" (the default), so
    // this line also goes to the container output.
    console.error(message);
    void logger.error(
      "Paid but no plan granted",
      { accountId, checkoutId: paid.checkoutId },
      LOG_SOURCE
    );
    const delivered = await raiseOperationsAlert(
      `paid-not-granted:${paid.checkoutId}`,
      "critical",
      message,
      { fallbackTo: FALLBACK_RECIPIENT, requireDelivery: true }
    );
    // Give the claim back: the next checkout attempt or redelivery sends it.
    if (!delivered && row) {
      await prisma.creemCheckoutAttempt.updateMany({
        where,
        data: { alertedAt: null },
      });
    }
  } catch {
    console.error(
      `Could not raise the paid-but-no-plan alert. Creem checkout ${paid.checkoutId}.`
    );
  }
}
