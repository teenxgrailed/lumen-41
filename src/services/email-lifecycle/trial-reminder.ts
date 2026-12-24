import type { Person, RuleKey } from "./types";

/**
 * The `trial_ending_email` flag: the trial-ending reminder for a person who is
 * not on the whole programme. It allows one rule, `trial-ending-3d`, and the
 * person gets one trial-ending mail in all, from either sender.
 */

export const TRIAL_REMINDER_RULE = "trial-ending-3d";

/** Every ledger key that is a trial-ending mail. */
export const TRIAL_MAIL_RULES: readonly RuleKey[] = [
  "trial-ending-3d",
  "trial-ending-0d",
];

/** This rule reaches this person through the trial reminder flag alone. */
export function isTrialReminderOnly(rule: RuleKey, person: Person): boolean {
  return (
    rule === TRIAL_REMINDER_RULE &&
    Boolean(person.trialReminderOn) &&
    !person.flagOn
  );
}

/**
 * The age limit: only a trial that started at or after the moment the flag was
 * turned on. Fails closed, so with no cut-off stored everybody is too old.
 */
export function isTrialTooOld(person: Person): boolean {
  const since = person.trialReminderSince;
  return !since || !person.trial || person.trial.startedAt < since;
}
