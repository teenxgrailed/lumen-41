import * as Sentry from "@sentry/node";

import { EmailService } from "@/lib/email/email-service";
import { getOpsAlertTemplate } from "@/lib/email/templates/ops-alert";
import { logger } from "@/lib/logger";
import { getRedisConnection } from "@/lib/queue/connection";
import {
  PAYMENT_ALERT_TAG,
  type PaymentAlert,
} from "@/lib/sentry/payment-alert";

const LOG_SOURCE = "OperationsAlerts";

export type AlertLevel = "warning" | "critical";

/** One alert per key and level per five minutes, across web and worker. */
const DEDUPE_SECONDS = 300;
/** ioredis queues commands while Redis is down instead of failing them. */
const CLAIM_TIMEOUT_MS = 3_000;

export function alertRecipient(): string | null {
  return process.env.NEEDT_ALERT_EMAIL?.trim() || null;
}

/** NEEDT_ALERT_EMAIL, else the fallback the alert names, else nobody. */
export function alertMailRecipient(fallbackTo: string): string;
export function alertMailRecipient(fallbackTo?: string): string | null;
export function alertMailRecipient(fallbackTo?: string) {
  return alertRecipient() ?? fallbackTo ?? null;
}

/**
 * The one way an alert mail is built and sent: template, sender and Resend.
 * Throws when the send fails; an empty `jobId` means the mail was dropped.
 */
export async function sendAlertMail(
  to: string,
  level: AlertLevel,
  message: string
) {
  const mail = getOpsAlertTemplate(level, message);
  return EmailService.sendEmail({
    to,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
  });
}

async function claimAlertSlot(
  key: string,
  level: AlertLevel,
  seconds: number = DEDUPE_SECONDS
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const acquired = await Promise.race([
      getRedisConnection().set(
        `needt:operations-alert:${key}:${level}`,
        "1",
        "EX",
        seconds,
        "NX"
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Redis did not answer")),
          CLAIM_TIMEOUT_MS
        );
      }),
    ]);
    return Boolean(acquired);
  } catch (error) {
    // Redis being unreachable is itself worth hearing about, so let the alert
    // through rather than swallowing it with the deduplication.
    void logger.warn(
      "Alert deduplication unavailable; sending anyway",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return true;
  } finally {
    clearTimeout(timer);
  }
}

/** False only when a mail was due and could not be sent. */
async function emailOwner(
  level: AlertLevel,
  message: string,
  fallbackTo?: string
) {
  const to = alertMailRecipient(fallbackTo);
  if (!to) return true;
  try {
    await sendAlertMail(to, level, message);
    return true;
  } catch (error) {
    void logger.error(
      "Failed to deliver an operations alert by email",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return false;
  }
}

/**
 * Raise an operational alert on every channel the owner actually reads.
 *
 * Sentry already received these; a dashboard nobody opens is not an alert.
 * Critical alerts also go to `NEEDT_ALERT_EMAIL` through the same Resend
 * sender the product uses. Warnings stay in Sentry — paging on a two-minute
 * queue backlog teaches the owner to ignore the channel.
 *
 * Deduplication is shared, so the web container and the worker observing the
 * same fault send one message between them, not two.
 *
 * `fallbackTo` is for alerts about money, which must reach a person even
 * without `NEEDT_ALERT_EMAIL`. With `requireDelivery` the answer is also false
 * when the mail failed, so the caller can try again. `payment` names the alert
 * in Sentry, where the message itself is dropped.
 */
export async function raiseOperationsAlert(
  key: string,
  level: AlertLevel,
  message: string,
  options: {
    fallbackTo?: string;
    requireDelivery?: boolean;
    payment?: PaymentAlert;
    /** How long the same alert stays quiet after being raised. */
    repeatAfterSeconds?: number;
  } = {}
): Promise<boolean> {
  if (!(await claimAlertSlot(key, level, options.repeatAfterSeconds))) {
    return false;
  }

  const severity = level === "critical" ? "fatal" : "warning";
  Sentry.captureMessage(
    message,
    options.payment
      ? { level: severity, tags: { [PAYMENT_ALERT_TAG]: options.payment } }
      : severity
  );
  void logger.warn("Operations alert", { key, level, message }, LOG_SOURCE);
  const mailed =
    level !== "critical" ||
    (await emailOwner(level, message, options.fallbackTo));
  return options.requireDelivery ? mailed : true;
}
