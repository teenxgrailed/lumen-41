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
import { TRIAL_MAIL_RULES, TRIAL_REMINDER_RULE } from "./trial-reminder";
import type { Person } from "./types";

/**
 * Who the trial-ending reminder would reach in the first 24 hours after
 * `trial_ending_email` is turned on for everybody. It runs the engine's own
 * `decide` at each sweep time, reads only, and returns counts only: no
 * address, name or id. It imports nothing that can send.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** The worker sweeps this often (`email-lifecycle-sweep`). */
const SWEEP_MS = 15 * 60 * 1000;
const WINDOW_MS = DAY_MS;
const BATCH = 200;

export type TrialReminderPlan = {
  windowHours: number;
  footerNameAndAddressSet: boolean;
  /** Unended trials that could become due in the window. */
  trialsEndingWithin4Days: number;
  wouldReceiveIfFooterSet: {
    total: number;
    subjectEndsInThreeDays: number;
    subjectNamesTheDate: number;
  };
  wouldReceiveAsConfiguredNow: number;
  /** Due later, or waiting for a send window that opens after the 24 hours. */
  notDueWithin24Hours: number;
  /** `email_program` is on for them: this flag changes nothing. */
  onTheWholeEmailProgramme: number;
  /** Count per reason. */
  notReceiving: Record<string, number>;
};

type Outcome =
  | { kind: "send"; at: Date }
  | { kind: "skip"; reason: string }
  | { kind: "later" };

function simulate(
  person: Person,
  ledger: ReadonlyMap<string, LedgerRow>,
  now: Date
): Outcome {
  const rule = RULES[TRIAL_REMINDER_RULE];
  const row = ledger.get(ledgerKey(person.userId, rule.key, ""));
  for (let step = 0; step <= WINDOW_MS; step += SWEEP_MS) {
    const at = newDate(now.getTime() + step);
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
      /* "already" covers a sent mail and a row that was closed unsent. */
      const earlier =
        existing?.status === "sent" ? "already-mailed" : "handled-before";
      return {
        kind: "skip",
        reason: decision.reason === "already" ? earlier : decision.reason,
      };
    }
  }
  return { kind: "later" };
}

export async function planTrialReminders(
  now: Date = newDate()
): Promise<TrialReminderPlan> {
  const settings = await getEmailProgramSettings();
  const users = await prisma.user.findMany({
    where: {
      trialGrant: {
        endsAt: { gt: now, lte: newDate(now.getTime() + 4 * DAY_MS) },
      },
    },
    select: { id: true },
  });
  const plan: TrialReminderPlan = {
    windowHours: WINDOW_MS / (60 * 60 * 1000),
    footerNameAndAddressSet: Boolean(settings.footer),
    trialsEndingWithin4Days: users.length,
    wouldReceiveIfFooterSet: {
      total: 0,
      subjectEndsInThreeDays: 0,
      subjectNamesTheDate: 0,
    },
    wouldReceiveAsConfiguredNow: 0,
    notDueWithin24Hours: 0,
    onTheWholeEmailProgramme: 0,
    notReceiving: {},
  };
  const would = plan.wouldReceiveIfFooterSet;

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
      const person = people.get(id);
      if (!person) continue;
      if (person.flagOn) {
        plan.onTheWholeEmailProgramme += 1;
        continue;
      }
      if (switchedOff.has(id)) {
        plan.notReceiving["switched-off-for-them"] =
          (plan.notReceiving["switched-off-for-them"] ?? 0) + 1;
        continue;
      }
      const outcome = simulate(
        { ...person, trialReminderOn: true },
        ledger,
        now
      );
      if (outcome.kind === "later") {
        plan.notDueWithin24Hours += 1;
      } else if (outcome.kind === "skip") {
        plan.notReceiving[outcome.reason] =
          (plan.notReceiving[outcome.reason] ?? 0) + 1;
      } else {
        const left =
          (person.trial?.endsAt.getTime() ?? 0) - outcome.at.getTime();
        would.total += 1;
        if (Math.ceil(left / DAY_MS) < 3) would.subjectNamesTheDate += 1;
        else would.subjectEndsInThreeDays += 1;
      }
    }
  }
  plan.wouldReceiveAsConfiguredNow = settings.footer ? would.total : 0;
  return plan;
}
