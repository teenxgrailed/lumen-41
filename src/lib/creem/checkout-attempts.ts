/**
 * The checkouts an account opened and has not been granted yet. Between paying
 * and the webhook landing the account still reads as unpaid (Back from the
 * success page reaches the card step again), so a new checkout is only sold
 * after Creem has said the earlier ones were not paid. Only Creem's checkout
 * status decides: "pending" (closed without paying) never blocks a retry.
 */
import { getCreemClient } from "@/lib/creem/client";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "CreemCheckoutAttempts";

/** Newest first; more open ones than this cannot be made within the rate limit's hour. */
const CHECKED = 10;

export type EarlierCheckout =
  | { outcome: "paid" }
  | { outcome: "processing"; checkoutUrl: string }
  | null;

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
export async function forgetCheckout(creemCheckoutId: string) {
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

/** A granted subscription leaves a cursor, whichever webhook event granted it. */
async function alreadyGranted(userId: string, subscription: unknown) {
  const id =
    typeof subscription === "string"
      ? subscription
      : (subscription as { id?: string } | undefined)?.id;
  if (!id) return false;
  return Boolean(
    await prisma.creemSubscriptionCursor.findUnique({
      where: {
        userId_creemSubscriptionId: { userId, creemSubscriptionId: id },
      },
    })
  );
}

async function askCreem(checkoutId: string) {
  try {
    return await getCreemClient().checkouts.retrieve(checkoutId);
  } catch (error) {
    // Creem does not know it (keys moved between test and live): not a payment.
    if ((error as { statusCode?: number }).statusCode === 404) return null;
    // Anything else leaves the question open, and nothing is sold on a guess.
    throw error;
  }
}

export async function earlierCheckout(
  userId: string
): Promise<EarlierCheckout> {
  const attempts = await prisma.creemCheckoutAttempt.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: CHECKED,
  });
  const answers = await Promise.all(
    attempts.map(async (attempt) => ({
      attempt,
      checkout: await askCreem(attempt.creemCheckoutId),
    }))
  );

  let processing: EarlierCheckout = null;
  for (const { attempt, checkout } of answers) {
    if (!checkout || checkout.status === "expired") {
      await forgetCheckout(attempt.creemCheckoutId);
    } else if (checkout.status === "completed") {
      if (!(await alreadyGranted(userId, checkout.subscription))) {
        return { outcome: "paid" };
      }
      await forgetCheckout(attempt.creemCheckoutId);
    } else if (checkout.status === "processing") {
      processing ??= {
        outcome: "processing",
        checkoutUrl: attempt.checkoutUrl,
      };
    }
  }
  return processing;
}
