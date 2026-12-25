import {
  BillingProvider,
  Prisma,
  SubscriptionPlan,
  type SubscriptionStatus,
} from "@prisma/client";

import {
  authorizeLifetimeCompletion,
  consumeLifetimeReservation,
} from "@/lib/creem/lifetime-cap";
import {
  reportPaidNotGranted,
  reportProOnLifetime,
} from "@/lib/creem/payment-alerts";
import { settlePendingCreemCancel } from "@/lib/creem/pending-cancel";
import {
  HARMLESS_IGNORES,
  mapCreemEventToSubscription,
} from "@/lib/creem/webhook-mapping";
import { newDate } from "@/lib/date-utils";
import { effectiveSubscriptionPlan } from "@/lib/entitlements";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { purchasePlan, sendUmamiPurchase } from "@/lib/umami-server";

import type { CreemBillingEvent } from "./webhook-mapping";

const LOG_SOURCE = "CreemWebhookProcessor";

const SERIALIZABLE_RETRIES = 3;

/**
 * Receipt outcomes of a completed checkout after which the account holds what
 * it paid for. Its `CreemCheckoutAttempt` row goes; any other outcome keeps
 * it, so what was paid and not granted is not sold a second time.
 */
const SETTLED_OUTCOMES: ReadonlySet<string> = new Set([
  "processed",
  "processed_without_lifetime_reservation",
  "stale_event",
  "equal_time_weaker_event",
  "lifetime_preserved",
  "apple_active",
]);

type SubscriptionState = {
  status: SubscriptionStatus;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
};

function restrictionLevel(state: SubscriptionState) {
  if (state.status === "CANCELED") {
    return state.currentPeriodEnd ? 4 : 5;
  }
  if (state.status === "PAYMENT_FAILED") return 3;
  if (state.status === "PAST_DUE") return 2;
  return state.cancelAtPeriodEnd ? 1 : 0;
}

function isRetryableTransaction(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2034"
  );
}

async function serializableTransaction<T>(
  operation: (transaction: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  for (let attempt = 0; attempt < SERIALIZABLE_RETRIES; attempt += 1) {
    try {
      return await prisma.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error) {
      if (
        !isRetryableTransaction(error) ||
        attempt === SERIALIZABLE_RETRIES - 1
      ) {
        throw error;
      }
    }
  }
  throw new Error("Serializable Creem webhook retry limit reached.");
}

export async function processCreemBillingEvent(event: CreemBillingEvent) {
  const result = await applyCreemBillingEvent(event);
  if ("supersededSubscriptionId" in result && result.supersededSubscriptionId) {
    // The pending marker is already committed with the grant; this is the first
    // try. A failure leaves it for the worker sweep (retryPendingCreemCancels).
    await settlePendingCreemCancel(
      result.userId,
      result.supersededSubscriptionId
    );
  }
  if (
    "unwantedRenewalFor" in result &&
    result.unwantedRenewalFor &&
    typeof event.object.id === "string"
  ) {
    void reportProOnLifetime({
      checkoutId: event.object.id,
      accountId: result.unwantedRenewalFor,
    });
  }
  if (
    event.eventType === "checkout.completed" &&
    !result.processed &&
    !HARMLESS_IGNORES.has(result.reason ?? "")
  ) {
    const checkoutId = event.object.id;
    if (typeof checkoutId === "string") {
      // Not awaited: the answer to Creem must not wait for Redis or mail.
      void reportPaidNotGranted({
        checkoutId,
        accountId: mapCreemEventToSubscription(event)?.userId ?? null,
      });
    }
  }
  // One `purchase` per payment: the completed checkout, once it has been
  // applied (a replay, a stale or a refused event answers processed: false).
  // Renewals and plan updates are other event types and are not purchases.
  if (result.processed && event.eventType === "checkout.completed") {
    const mutation = mapCreemEventToSubscription(event);
    const plan =
      mutation &&
      purchasePlan(mutation.data.plan, mutation.data.interval ?? null);
    if (plan) void sendUmamiPurchase(plan);
  }
  return result;
}

async function applyCreemBillingEvent(event: CreemBillingEvent) {
  const eventId = event.id.trim();
  const eventCreatedAt = newDate(event.createdAt);
  if (!eventId || Number.isNaN(eventCreatedAt.getTime())) {
    return { processed: false, reason: "invalid_event" as const };
  }

  const mutation = mapCreemEventToSubscription(event);
  if (!mutation) {
    return { processed: false, reason: "unknown_product" as const };
  }

  return serializableTransaction(async (transaction) => {
    const existing =
      mutation.creemSubscriptionId || mutation.creemCustomerId
        ? await transaction.subscription.findFirst({
            where: {
              OR: [
                ...(mutation.creemSubscriptionId
                  ? [{ creemSubscriptionId: mutation.creemSubscriptionId }]
                  : []),
                ...(mutation.creemCustomerId
                  ? [{ creemCustomerId: mutation.creemCustomerId }]
                  : []),
              ],
            },
            select: {
              userId: true,
              plan: true,
              status: true,
              creemSubscriptionId: true,
              currentPeriodEnd: true,
              cancelAtPeriodEnd: true,
              lastCreemEventId: true,
              lastCreemEventAt: true,
              provider: true,
            },
          })
        : null;
    const userId = existing?.userId || mutation.userId;
    if (!userId) {
      return { processed: false, reason: "missing_user" as const };
    }

    const currentSubscription =
      existing ??
      (await transaction.subscription.findUnique({
        where: { userId },
        select: {
          userId: true,
          plan: true,
          status: true,
          creemSubscriptionId: true,
          currentPeriodEnd: true,
          cancelAtPeriodEnd: true,
          lastCreemEventId: true,
          lastCreemEventAt: true,
          provider: true,
        },
      }));
    const subscriptionCursor = mutation.creemSubscriptionId
      ? await transaction.creemSubscriptionCursor.findUnique({
          where: {
            userId_creemSubscriptionId: {
              userId,
              creemSubscriptionId: mutation.creemSubscriptionId,
            },
          },
        })
      : null;
    const legacyCurrentCursor =
      !subscriptionCursor &&
      currentSubscription?.creemSubscriptionId ===
        mutation.creemSubscriptionId &&
      currentSubscription.lastCreemEventAt
        ? {
            lastEventAt: currentSubscription.lastCreemEventAt,
            restrictionLevel: restrictionLevel(currentSubscription),
          }
        : null;
    const claimedSubscriptionCursor = subscriptionCursor ?? legacyCurrentCursor;
    const storedSubscriptionCursor = currentSubscription?.creemSubscriptionId
      ? currentSubscription.creemSubscriptionId === mutation.creemSubscriptionId
        ? claimedSubscriptionCursor
        : await transaction.creemSubscriptionCursor.findUnique({
            where: {
              userId_creemSubscriptionId: {
                userId,
                creemSubscriptionId: currentSubscription.creemSubscriptionId,
              },
            },
          })
      : null;
    const olderThanClaimedSubscription = Boolean(
      claimedSubscriptionCursor?.lastEventAt &&
        claimedSubscriptionCursor.lastEventAt > eventCreatedAt
    );
    const sameClaimedSubscriptionTimestamp = Boolean(
      claimedSubscriptionCursor?.lastEventAt &&
        claimedSubscriptionCursor.lastEventAt.getTime() ===
          eventCreatedAt.getTime()
    );
    const weakerAtSameTimestamp = Boolean(
      sameClaimedSubscriptionTimestamp &&
        claimedSubscriptionCursor &&
        restrictionLevel(mutation.data) <
          claimedSubscriptionCursor.restrictionLevel
    );
    const isRecurringMutation =
      mutation.data.plan !== SubscriptionPlan.LIFETIME;
    const missingSubscriptionIdentity = Boolean(
      isRecurringMutation && !mutation.creemSubscriptionId
    );
    const differentSubscriptionId = Boolean(
      isRecurringMutation &&
        currentSubscription &&
        currentSubscription.creemSubscriptionId !== mutation.creemSubscriptionId
    );
    const incomingGrantsAccess = restrictionLevel(mutation.data) === 0;
    // Level 5 is an ended subscription; level 4 is one canceled but paid
    // through its period end. Checkout lets a canceled Pro buy again, so the
    // replacement must be able to take over during that grace. A subscription
    // that is still renewing or failing to pay (levels 0 to 3) is never
    // replaced here.
    const storedSubscriptionIdentityEnded = Boolean(
      !currentSubscription?.creemSubscriptionId ||
        (storedSubscriptionCursor?.restrictionLevel !== undefined &&
          storedSubscriptionCursor.restrictionLevel >= 4)
    );
    const canEstablishSubscriptionIdentity = Boolean(
      mutation.creemSubscriptionId &&
        incomingGrantsAccess &&
        storedSubscriptionIdentityEnded
    );
    const blockedSubscriptionIdentity = Boolean(
      differentSubscriptionId && !canEstablishSubscriptionIdentity
    );
    const restrictiveEventWithoutEstablishedIdentity = Boolean(
      isRecurringMutation &&
        restrictionLevel(mutation.data) > 0 &&
        currentSubscription?.creemSubscriptionId !==
          mutation.creemSubscriptionId
    );
    const lifetimePreserved = Boolean(currentSubscription?.plan === "LIFETIME");
    // While an App Store plan is live, a late event for the Creem
    // subscription it replaced (the row's old id, or a cursor the Apple
    // takeover closed) and any event that grants nothing change nothing.
    // A new paid Creem purchase is never dropped: it applies below, and the
    // still-renewing App Store side is flagged (only the buyer can cancel it).
    const appleLive = Boolean(
      currentSubscription?.provider === BillingProvider.APPLE &&
        effectiveSubscriptionPlan(currentSubscription) !== SubscriptionPlan.FREE
    );
    const forReplacedCreemSubscription = Boolean(
      mutation.creemSubscriptionId &&
        (mutation.creemSubscriptionId ===
          currentSubscription?.creemSubscriptionId ||
          subscriptionCursor?.restrictionLevel === 5)
    );
    const appleActive =
      appleLive && (forReplacedCreemSubscription || !incomingGrantsAccess);
    const appleStillRenews = Boolean(
      appleLive &&
        !appleActive &&
        currentSubscription?.plan === SubscriptionPlan.PRO &&
        currentSubscription.status !== "CANCELED"
    );
    const user = await transaction.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) {
      return { processed: false, reason: "missing_user" as const };
    }

    const lifetimeAuthorization =
      mutation.data.plan === SubscriptionPlan.LIFETIME &&
      !appleActive &&
      !lifetimePreserved &&
      !olderThanClaimedSubscription &&
      !weakerAtSameTimestamp
        ? await authorizeLifetimeCompletion(transaction, {
            userId,
            reservationId: mutation.lifetimeReservationId,
            checkoutId: mutation.checkoutId,
            requestId: mutation.checkoutRequestId,
          })
        : null;
    const unreservedLifetime = Boolean(lifetimeAuthorization?.unreserved);
    const outcome = appleActive
      ? "apple_active"
      : olderThanClaimedSubscription
        ? "stale_event"
        : weakerAtSameTimestamp
          ? "equal_time_weaker_event"
          : lifetimePreserved
            ? "lifetime_preserved"
            : missingSubscriptionIdentity
              ? "missing_subscription_identity"
              : blockedSubscriptionIdentity ||
                  restrictiveEventWithoutEstablishedIdentity
                ? "subscription_identity_mismatch"
                : unreservedLifetime
                  ? "processed_without_lifetime_reservation"
                  : "processed";

    const receipt = await transaction.creemWebhookEvent.createMany({
      data: [
        {
          id: eventId,
          userId,
          eventType: event.eventType,
          eventCreatedAt,
          outcome,
        },
      ],
      skipDuplicates: true,
    });
    // The row goes in the grant's own transaction; a replay of a settled
    // event clears one that is still there.
    if (mutation.checkoutId) {
      const settled =
        receipt.count === 0
          ? (
              await transaction.creemWebhookEvent.findUnique({
                where: { id: eventId },
                select: { outcome: true },
              })
            )?.outcome
          : outcome;
      if (settled && SETTLED_OUTCOMES.has(settled)) {
        await transaction.creemCheckoutAttempt.deleteMany({
          where: { creemCheckoutId: mutation.checkoutId },
        });
      }
    }
    if (receipt.count === 0) {
      return { processed: false, reason: "replayed_event" as const };
    }
    if (appleActive) {
      void logger.warn(
        "Creem event skipped: an App Store plan is live",
        { userId, eventId, eventType: event.eventType },
        LOG_SOURCE
      );
      return { processed: false, reason: "apple_active" as const };
    }
    if (olderThanClaimedSubscription) {
      return { processed: false, reason: "stale_event" as const };
    }
    if (weakerAtSameTimestamp) {
      return { processed: false, reason: "equal_time_weaker_event" as const };
    }
    if (lifetimePreserved) {
      // A Pro subscription never granted before, on a Lifetime account: paid
      // for nothing, and it renews. The one Lifetime replaced has a cursor.
      const unwantedRenewal = Boolean(
        event.eventType === "checkout.completed" &&
          isRecurringMutation &&
          incomingGrantsAccess &&
          mutation.creemSubscriptionId &&
          !claimedSubscriptionCursor
      );
      return {
        processed: false,
        reason: "lifetime_preserved" as const,
        ...(unwantedRenewal ? { unwantedRenewalFor: userId } : {}),
      };
    }
    if (missingSubscriptionIdentity) {
      return {
        processed: false,
        reason: "missing_subscription_identity" as const,
      };
    }
    if (
      blockedSubscriptionIdentity ||
      restrictiveEventWithoutEstablishedIdentity
    ) {
      return {
        processed: false,
        reason: "subscription_identity_mismatch" as const,
      };
    }

    if (mutation.creemSubscriptionId) {
      await transaction.creemSubscriptionCursor.upsert({
        where: {
          userId_creemSubscriptionId: {
            userId,
            creemSubscriptionId: mutation.creemSubscriptionId,
          },
        },
        create: {
          userId,
          creemSubscriptionId: mutation.creemSubscriptionId,
          lastEventId: eventId,
          lastEventAt: eventCreatedAt,
          restrictionLevel: restrictionLevel(mutation.data),
        },
        update: {
          lastEventId: eventId,
          lastEventAt: eventCreatedAt,
          restrictionLevel: restrictionLevel(mutation.data),
        },
      });
    }

    const keepsPaidThroughDate = [
      "subscription.active",
      "subscription.trialing",
      "subscription.paid",
      "subscription.past_due",
      "subscription.unpaid",
      "subscription.canceled",
      "subscription.scheduled_cancel",
      "subscription.update",
    ].includes(event.eventType);
    const subscriptionData =
      keepsPaidThroughDate &&
      !mutation.data.currentPeriodEnd &&
      currentSubscription?.currentPeriodEnd
        ? {
            ...mutation.data,
            currentPeriodEnd: currentSubscription.currentPeriodEnd,
          }
        : mutation.data;

    const supersededSubscriptionId =
      mutation.data.plan === SubscriptionPlan.LIFETIME &&
      currentSubscription?.provider !== BillingProvider.APPLE &&
      currentSubscription?.plan === SubscriptionPlan.PRO &&
      currentSubscription.status !== "CANCELED"
        ? currentSubscription.creemSubscriptionId
        : null;

    const subscription = await transaction.subscription.upsert({
      where: { userId },
      create: {
        userId,
        ...subscriptionData,
        provider: BillingProvider.CREEM,
        lastCreemEventId: eventId,
        lastCreemEventAt: eventCreatedAt,
      },
      update: {
        ...subscriptionData,
        provider: BillingProvider.CREEM,
        ...(appleStillRenews ? { appleConflictSince: newDate() } : {}),
        lastCreemEventId: eventId,
        lastCreemEventAt: eventCreatedAt,
        // Same transaction as the grant: if the post-commit cancel never runs,
        // the worker still finds this marker and finishes the job.
        ...(supersededSubscriptionId
          ? {
              pendingCreemCancelId: supersededSubscriptionId,
              pendingCreemCancelAttempts: 0,
              pendingCreemCancelNextAt: null,
            }
          : {}),
      },
    });
    if (mutation.data.plan === SubscriptionPlan.LIFETIME) {
      await consumeLifetimeReservation(
        transaction,
        lifetimeAuthorization?.reservationId ?? null
      );
      if (unreservedLifetime) {
        // The seat cap is enforced when a checkout is created, so this is a
        // paid purchase whose reservation never existed or expired while the
        // buyer paid. The plan is granted; the receipt records the anomaly.
        void logger.warn(
          "Granted Lifetime without a matching reservation",
          { userId, eventId, checkoutId: mutation.checkoutId },
          LOG_SOURCE
        );
      }
    }

    if (appleStillRenews) {
      // Escalation: the person now pays Creem and the App Store at once, and
      // only they can stop the App Store side. Billing shows both until Apple
      // reports the subscription no longer renews.
      void logger.error(
        "Creem purchase on top of a renewing App Store subscription: both bill",
        { userId, eventId, eventType: event.eventType },
        LOG_SOURCE
      );
    }

    return { processed: true, subscription, supersededSubscriptionId, userId };
  });
}
