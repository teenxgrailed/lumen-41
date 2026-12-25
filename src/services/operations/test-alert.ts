/**
 * "Send a test alert": proof that an alert about money reaches its inbox,
 * without a payment. It uses the recipient rule, template and sender of a
 * payment alert, and nothing else of it: no alert dedupe slot, no Sentry
 * capture, no billing row.
 */
import {
  alertMailRecipient,
  sendAlertMail,
} from "@/services/operations/alerts";

import { FALLBACK_RECIPIENT } from "@/lib/creem/payment-alerts";
import { EmailService } from "@/lib/email/email-service";
import { logger } from "@/lib/logger";
import { getRedisConnection } from "@/lib/queue/connection";
import { withRedisTimeout } from "@/lib/security/rate-limit";

const LOG_SOURCE = "TestAlert";

/** Its own prefix: the real alerts claim `needt:operations-alert:*`. */
const SLOT_KEY = "needt:admin-test-alert";
export const TEST_ALERT_COOLDOWN_SECONDS = 60;

/** The template puts the first 80 characters in the subject. */
export const TEST_ALERT_MESSAGE =
  "TEST ONLY, nobody paid. This checks that Needt alert mail reaches this inbox.";

export type TestAlertResult =
  | { sent: true; to: string; messageId: string }
  | { sent: false; to: string; status: 429 | 502 | 503; error: string };

export function testAlertRecipient(): string {
  return alertMailRecipient(FALLBACK_RECIPIENT);
}

function resendProblem(): string | null {
  if (!process.env.RESEND_API_KEY) return "RESEND_API_KEY is not set.";
  try {
    EmailService.formatSender("Needt");
    return null;
  } catch {
    return "RESEND_FROM_EMAIL is not set or is not one mailbox.";
  }
}

export async function sendTestAlert(): Promise<TestAlertResult> {
  const to = testAlertRecipient();
  const notSent = (status: 429 | 502 | 503, error: string) =>
    ({ sent: false, to, status, error }) as const;

  const problem = resendProblem();
  if (problem) return notSent(503, `Resend is not configured. ${problem}`);

  // Shared by every server instance. Without Redis there is no limit, so
  // nothing is sent (a real alert goes out anyway; a test can wait).
  try {
    const claimed = await withRedisTimeout(
      getRedisConnection().set(
        SLOT_KEY,
        "1",
        "EX",
        TEST_ALERT_COOLDOWN_SECONDS,
        "NX"
      )
    );
    if (!claimed) return notSent(429, "Wait a minute before the next test.");
  } catch (error) {
    void logger.warn(
      "Test alert refused: the limit cannot be checked",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return notSent(503, "Not sent. Redis did not answer, try again later.");
  }

  try {
    const { jobId } = await sendAlertMail(to, "critical", TEST_ALERT_MESSAGE);
    if (!jobId) {
      return notSent(
        502,
        "Failed. No message id came back, so treat it as not sent."
      );
    }
    return { sent: true, to, messageId: jobId };
  } catch (error) {
    void logger.warn(
      "Test alert failed",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return notSent(502, "Failed. The mail was not sent, see the server log.");
  }
}
