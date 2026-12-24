import { newDate } from "@/lib/date-utils";

import { TRIAL_MAIL_RULES, isTrialReminderOnly } from "./trial-reminder";
import type { ExistingSend, Person, RuleKey } from "./types";

/**
 * Reading the `EmailSend` ledger: pure, so the engine and the trial-reminder
 * dry run see a row the same way.
 */

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/** A claim with no result after this long is treated as a crash. */
export const CLAIM_TTL_MINUTES = 15;
export const MAX_ATTEMPTS = 3;
export const RETRY_AFTER_HOURS = 1;

const plus = (date: Date, ms: number) => newDate(date.getTime() + ms);

export type LedgerRow = {
  id: string;
  userId: string | null;
  ruleKey: string;
  dedupeKey: string;
  status: string;
  deferUntil: Date | null;
  attempts: number;
  claimedAt: Date | null;
  updatedAt: Date;
  reason?: string | null;
};

/**
 * What `decide` should see for an existing ledger row: a fresh claim and a
 * sent or skipped row end the rule; a failure waits an hour and stops after
 * three tries; a stale claim is a crash and is retried.
 */
export function existingFor(
  row: LedgerRow | undefined,
  now: Date
): ExistingSend {
  if (!row) return null;
  if (row.status === "claimed") {
    const stale =
      !row.claimedAt ||
      row.claimedAt < plus(now, -CLAIM_TTL_MINUTES * MINUTE_MS);
    return stale ? { status: "retry", deferUntil: null } : row;
  }
  if (row.status === "failed") {
    if (row.attempts >= MAX_ATTEMPTS) {
      return { status: "skipped", deferUntil: null };
    }
    const retryAt = plus(row.updatedAt, RETRY_AFTER_HOURS * HOUR_MS);
    return retryAt > now
      ? { status: "deferred", deferUntil: retryAt }
      : { status: "retry", deferUntil: null };
  }
  return { status: row.status, deferUntil: row.deferUntil };
}

export const ledgerKey = (userId: string, ruleKey: string, dedupe: string) =>
  `${userId}|${ruleKey}|${dedupe}`;

/** `reason` on the sent row of a reminder that the trial flag alone sent. */
export const TRIAL_REMINDER_SENT = "trial-reminder-only";

/**
 * The reminder on its own is one mail. While only that flag is on for a
 * person, any trial-ending mail already sent ends it; and once such a reminder
 * went out, neither trial rule sends again, even if the whole programme is
 * turned on afterwards.
 */
export function trialMailExisting(
  person: Person,
  rule: RuleKey,
  ledger: ReadonlyMap<string, LedgerRow>,
  own: ExistingSend
): ExistingSend {
  if (!TRIAL_MAIL_RULES.includes(rule)) return own;
  const reminderOnly = isTrialReminderOnly(rule, person);
  const mailed = TRIAL_MAIL_RULES.some((key) => {
    const row = ledger.get(ledgerKey(person.userId, key, ""));
    return (
      row?.status === "sent" &&
      (reminderOnly || row.reason === TRIAL_REMINDER_SENT)
    );
  });
  return mailed ? { status: "sent", deferUntil: null } : own;
}
