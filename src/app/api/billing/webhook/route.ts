import { NextRequest, NextResponse } from "next/server";

import {
  type FlatCheckoutCompleted,
  type FlatDisputeCreated,
  type FlatRefundCreated,
  type FlatSubscriptionEvent,
  Webhook,
} from "@creem_io/nextjs";
import * as Sentry from "@sentry/nextjs";

import {
  type CreemRevocationEventType,
  processCreemRevocationEvent,
} from "@/lib/creem/revocation";
import {
  CreemBillingEventType,
  HARMLESS_IGNORES,
} from "@/lib/creem/webhook-mapping";
import { processCreemBillingEvent } from "@/lib/creem/webhook-processor";
import { logger } from "@/lib/logger";
import {
  PAYMENT_ALERT_TAG,
  type PaymentAlert,
} from "@/lib/sentry/payment-alert";

const LOG_SOURCE = "CreemWebhookAPI";

/** Names the problem in Sentry; the ids are in the log line beside it. */
function signal(name: PaymentAlert) {
  Sentry.captureMessage(name, {
    level: "error",
    tags: { [PAYMENT_ALERT_TAG]: name },
  });
}

async function handleEvent(
  eventType: CreemBillingEventType,
  object: FlatCheckoutCompleted | FlatSubscriptionEvent<string>
) {
  const result = await processCreemBillingEvent({
    id: object.webhookId,
    createdAt: object.webhookCreatedAt,
    eventType,
    object: object as unknown as Record<string, unknown>,
  });
  if (!result.processed) {
    const reason = result.reason || "unknown";
    /* A finished payment that granted nothing is a customer who paid for a
       plan they do not have. That is an error, not a warning: errors are
       always kept and alert the owner; the log level can hide warnings. */
    if (eventType === "checkout.completed" && !HARMLESS_IGNORES.has(reason)) {
      await logger.error(
        "Creem payment completed but no plan was granted",
        { eventType, reason, webhookId: object.webhookId },
        LOG_SOURCE
      );
      return;
    }
    await logger.warn(
      "Ignored Creem billing event",
      { eventType, reason, webhookId: object.webhookId },
      LOG_SOURCE
    );
    return;
  }
  logger.info(
    "Processed Creem billing event",
    { eventType, webhookId: object.webhookId },
    LOG_SOURCE
  );
}

async function handleRevocation(
  eventType: CreemRevocationEventType,
  object: FlatRefundCreated | FlatDisputeCreated
) {
  const result = await processCreemRevocationEvent({
    id: object.webhookId,
    createdAt: object.webhookCreatedAt,
    eventType,
    object: object as unknown as Record<string, unknown>,
  });
  /* A refund or chargeback that found no subscription revokes nothing: the
     person keeps a plan they were paid back for. Same reason as above. */
  const details = {
    eventType,
    outcome: result.outcome,
    webhookId: object.webhookId,
  };
  if (result.outcome === "missing_subscription") {
    signal("refund-not-applied");
    await logger.error(
      "Creem refund or dispute matched no subscription",
      details,
      LOG_SOURCE
    );
    return;
  }
  await logger.warn("Handled Creem revocation event", details, LOG_SOURCE);
}

export async function POST(request: NextRequest) {
  const webhookSecret = process.env.CREEM_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    signal("webhook-failed");
    return NextResponse.json(
      { error: "Creem webhook is not configured." },
      { status: 503 }
    );
  }

  const handler = Webhook({
    webhookSecret,
    onCheckoutCompleted: (event) => handleEvent("checkout.completed", event),
    onSubscriptionActive: (event) => handleEvent("subscription.active", event),
    onSubscriptionTrialing: (event) =>
      handleEvent("subscription.trialing", event),
    onSubscriptionPaid: (event) => handleEvent("subscription.paid", event),
    onSubscriptionCanceled: (event) =>
      handleEvent("subscription.canceled", event),
    onSubscriptionScheduledCancel: (event) =>
      handleEvent("subscription.scheduled_cancel", event),
    onSubscriptionPastDue: (event) =>
      handleEvent("subscription.past_due", event),
    onSubscriptionUnpaid: (event) => handleEvent("subscription.unpaid", event),
    onSubscriptionExpired: (event) =>
      handleEvent("subscription.expired", event),
    onSubscriptionPaused: (event) => handleEvent("subscription.paused", event),
    onSubscriptionUpdate: (event) => handleEvent("subscription.update", event),
    onRefundCreated: (event) => handleRevocation("refund.created", event),
    onDisputeCreated: (event) => handleRevocation("dispute.created", event),
  });

  const response = await handler(request);
  if (!response.ok) {
    // Only our own failure: anyone can post here with a wrong signature.
    if (response.status >= 500) signal("webhook-failed");
    await logger.warn(
      "Creem webhook request failed verification or processing",
      { status: response.status },
      LOG_SOURCE
    );
  }
  return response;
}
