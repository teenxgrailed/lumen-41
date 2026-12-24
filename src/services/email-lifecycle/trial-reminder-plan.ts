import { newDate } from "@/lib/date-utils";
import { getEmailProgramSettings } from "@/lib/email/program-settings";
import { TRIAL_ENDING_EMAIL } from "@/lib/feature-flags-keys";
import { prisma } from "@/lib/prisma";

import { decide } from "./decide";
import {
  type LedgerRow,
  existingFor,
  ledgerKey,
  trialMailExisting,
} from "./ledger";
import { loadPeople } from "./people";
import { RULES } from "./rules";
import { readTrialReminderCutoff } from "./trial-cutoff";
import {
  TRIAL_MAIL_RULES,
  TRIAL_REMINDER_RULE,
  isTrialTooOld,
} from "./trial-reminder";
import type { Person } from "./types";

/**
 * What `trial_ending_email` would do with every trial that is still running.
 * It applies the age limit and runs the engine's own `decide` at each sweep
 * time, reads only, and returns counts only: no address, name or id. It
 * imports nothing that can send.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** The worker sweeps this often (`email-lifecycle-sweep`). */
const SWEEP_MS = 15 * 60 * 1000;
const BATCH = 200;

/** Reasons that are the person's address or own choice. */
const OPTED_OUT = new Set(["suppressed", "category-off", "email-paused"]);

export type TrialReminderPlan = {
  footerNameAndAddressSet: boolean;
  /** Trials started before this get nothing. Null: nobody gets a mail. */
  cutOff: string | null;
  cutOffFrom: string;
  /** Every trial that has not ended: the five counts and `skippedOther`. */
  runningTrials: number;
  /** Would get the one reminder, if the footer is set. */
  eligible: number;
  eligibleDueWithin24Hours: number;
  skippedTooOld: number;
  skippedSuppressedOrUnsubscribed: number;
  alreadyMailed: number;
  /** `email_program` is on for them: this flag changes nothing. */
  onTheWholeEmailProgramme: number;
  /** Count per reason. */
  skippedOther: Record<string, number>;
};

type Outcome =
  | { kind: "send"; at: Date }
  | { kind: "skip"; reason: string }
  | { kind: "never" };

/** The first thing `decide` settles on, from now or the due time to the end. */
function simulate(
  person: Person,
  ledger: ReadonlyMap<string, LedgerRow>,
  now: Date
): Outcome {
  const rule = RULES[TRIAL_REMINDER_RULE];
  const row = ledger.get(ledgerKey(person.userId, rule.key, ""));
  const due = rule.dueAt(person, {}, now);
  if (!due || !person.trial) return { kind: "never" };
  const end = person.trial.endsAt.getTime();
  for (
    let time = Math.max(now.getTime(), due.getTime());
    time < end;
    time += SWEEP_MS
  ) {
    const at = newDate(time);
    const existing = trialMailExisting(
      person,
      rule.key,
      ledger,
      existingFor(row, at)
    );
    const decision = decide({
      rule,
      person,
      now: at,
      footerResolved: true,
      existing,
    });
    if (decision.kind === "send") return { kind: "send", at };
    if (decision.kind === "skip") {
      /* A row that was closed without a mail is not a mail. */
      return {
        kind: "skip",
        reason:
          decision.reason === "already" ? "handled-before" : decision.reason,
      };
    }
  }
  return { kind: "never" };
}

function wasMailed(
  person: Person,
  ledger: ReadonlyMap<string, LedgerRow>
): boolean {
  return Boolean(
    person.trial?.legacyThreeDaySentAt ||
      person.trial?.legacyEndedSentAt ||
      TRIAL_MAIL_RULES.some(
        (key) =>
          ledger.get(ledgerKey(person.userId, key, ""))?.status === "sent"
      )
  );
}

export async function planTrialReminders(
  now: Date = newDate()
): Promise<TrialReminderPlan> {
  const settings = await getEmailProgramSettings();
  const stored = await readTrialReminderCutoff();
  /* Before the flag is on, the cut-off would be the moment it is turned on. */
  const since = stored.flagOn ? stored.since : now;
  const users = await prisma.user.findMany({
    where: { trialGrant: { endsAt: { gt: now } } },
    select: { id: true },
  });
  const plan: TrialReminderPlan = {
    footerNameAndAddressSet: Boolean(settings.footer),
    cutOff: since?.toISOString() ?? null,
    cutOffFrom: !stored.flagOn
      ? "this run (the flag is off)"
      : since
        ? "flag turned on"
        : "none stored: nobody gets a mail",
    runningTrials: users.length,
    eligible: 0,
    eligibleDueWithin24Hours: 0,
    skippedTooOld: 0,
    skippedSuppressedOrUnsubscribed: 0,
    alreadyMailed: 0,
    onTheWholeEmailProgramme: 0,
    skippedOther: {},
  };
  const other = (reason: string) => {
    plan.skippedOther[reason] = (plan.skippedOther[reason] ?? 0) + 1;
  };

  const ids = users.map((user) => user.id);
  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH);
    const people = await loadPeople(chunk, now);
    const rows = await prisma.emailSend.findMany({
      where: {
        userId: { in: chunk },
        ruleKey: { in: [...TRIAL_MAIL_RULES] },
      },
      select: {
        id: true,
        userId: true,
        ruleKey: true,
        dedupeKey: true,
        status: true,
        deferUntil: true,
        attempts: true,
        claimedAt: true,
        updatedAt: true,
        reason: true,
      },
    });
    const ledger = new Map<string, LedgerRow>();
    for (const row of rows) {
      if (row.userId) {
        ledger.set(ledgerKey(row.userId, row.ruleKey, row.dedupeKey), row);
      }
    }

    /* A person's own override wins over the flag, so "off" stays off when it
       is turned on for everybody. */
    const switchedOff = new Set(
      (
        await prisma.featureFlagOverride.findMany({
          where: {
            flagKey: TRIAL_ENDING_EMAIL,
            userId: { in: chunk },
            enabled: false,
          },
          select: { userId: true },
        })
      ).map((row) => row.userId)
    );

    for (const id of chunk) {
      const loaded = people.get(id);
      if (!loaded) continue;
      const person: Person = {
        ...loaded,
        trialReminderOn: true,
        trialReminderSince: since,
      };
      if (person.flagOn) {
        plan.onTheWholeEmailProgramme += 1;
      } else if (switchedOff.has(id)) {
        other("switched-off-for-them");
      } else if (wasMailed(person, ledger)) {
        plan.alreadyMailed += 1;
      } else if (isTrialTooOld(person)) {
        plan.skippedTooOld += 1;
      } else {
        const outcome = simulate(person, ledger, now);
        if (outcome.kind === "send") {
          plan.eligible += 1;
          if (outcome.at.getTime() <= now.getTime() + DAY_MS) {
            plan.eligibleDueWithin24Hours += 1;
          }
        } else if (outcome.kind === "never") {
          other("no-send-time-before-the-end");
        } else if (OPTED_OUT.has(outcome.reason)) {
          plan.skippedSuppressedOrUnsubscribed += 1;
        } else {
          other(outcome.reason);
        }
      }
    }
  }
  return plan;
}
