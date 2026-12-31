import { loadPeople } from "@/services/email-lifecycle/people";
import type { Person } from "@/services/email-lifecycle/types";
import {
  type SendWindow,
  isInWindow,
  nextWindowStart,
  safeTimeZone,
} from "@/services/email-lifecycle/zone";

import { newDate } from "@/lib/date-utils";
import { EmailService } from "@/lib/email/email-service";
import { getTrialEndTemplate } from "@/lib/email/templates/trial-end";
import { unsubscribeUrl } from "@/lib/email/unsubscribe";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { TRIAL_END_NOTICE } from "@/lib/feature-flags-keys";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "TrialEndNotice";
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/** The key of this mail in the send ledger (`EmailSend`). */
export const TRIAL_END_RULE = "trial-end-notice";
/** Sent from three days before the end; later than that, at once. */
export const NOTICE_BEFORE_MS = 72 * HOUR_MS;
/** Waiting for the morning is fine unless it leaves less than this. */
const LAST_CALL_MS = 2 * HOUR_MS;
const CLAIM_TTL_MS = 15 * MINUTE_MS;
const RETRY_AFTER_MS = HOUR_MS;
const MAX_ATTEMPTS = 3;
/** Where "just reply" goes: the inbox a person reads. */
const REPLY_TO = "hello@needt.app";

/** A civil hour in the person's zone, weekends included: the date is fixed. */
const windowFor = (person: Person): SendWindow => ({
  startMinute: 9 * 60,
  endMinute: 20 * 60,
  weekends: true,
  quiet: person.quiet,
});

/** Why this person gets no notice, or null when they do. */
export function noNoticeReason(person: Person, now: Date): string | null {
  const endsAt = person.trial?.endsAt;
  if (!endsAt || endsAt <= now) return "no-running-trial";
  if (person.sandbox) return "sandbox";
  if (!person.email) return "no-email";
  if (!person.verifiedAt) return "unverified";
  if (person.deleting) return "deleting";
  if (person.suppressed) return "suppressed";
  if (person.preferences.paused) return "email-paused";
  // "Offers" is where Settings lists "Your trial ending": that no counts here.
  if (!person.preferences.categories.offers) return "unsubscribed";
  // Their account does not move to Free when the trial ends.
  if (person.paid) return "paid";
  if (person.gift && person.gift.endsAt > endsAt) return "gift";
  // One notice per trial, whoever sent it.
  if (person.trial?.legacyThreeDaySentAt) return "already-mailed";
  if (person.flagOn) return "email-programme";
  return null;
}

/** When the notice goes out: three days before, at a civil hour, before the end. */
export function noticeAt(person: Person, now: Date): Date {
  const endsAt = person.trial!.endsAt;
  const due = newDate(
    Math.max(now.getTime(), endsAt.getTime() - NOTICE_BEFORE_MS)
  );
  const { zone } = safeTimeZone(person.timeZone);
  const window = windowFor(person);
  if (isInWindow(due, zone, window)) return due;
  const next = nextWindowStart(due, zone, window);
  return next && next.getTime() <= endsAt.getTime() - LAST_CALL_MS ? next : due;
}

async function runningTrials(where: { endsBefore?: Date }, now: Date) {
  const grants = await prisma.trialGrant.findMany({
    where: {
      userId: { not: null },
      endsAt: {
        gt: now,
        ...(where.endsBefore ? { lte: where.endsBefore } : {}),
      },
    },
    select: { userId: true },
    orderBy: { endsAt: "asc" },
  });
  const ids = grants.flatMap(({ userId }) => (userId ? [userId] : []));
  return [...(await loadPeople(ids, now)).values()];
}

/** The ledger key: a trial that is ever granted again gets its own notice. */
const dedupe = (person: Person) => person.trial!.endsAt.toISOString();

const slot = (person: Person) => ({
  userId_ruleKey_dedupeKey: {
    userId: person.userId,
    ruleKey: TRIAL_END_RULE,
    dedupeKey: dedupe(person),
  },
});

/**
 * Takes the one slot this person's notice has, so two workers cannot both
 * send. Null: it was sent, is being sent, or failed too often or too recently.
 */
async function claim(
  person: Person,
  now: Date
): Promise<{ id: string; attempt: number } | null> {
  const row = await prisma.emailSend.findUnique({ where: slot(person) });
  if (!row) {
    try {
      const created = await prisma.emailSend.create({
        data: {
          userId: person.userId,
          ruleKey: TRIAL_END_RULE,
          dedupeKey: dedupe(person),
          category: "transactional",
          status: "claimed",
          claimedAt: now,
          attempts: 1,
        },
        select: { id: true },
      });
      return { id: created.id, attempt: 1 };
    } catch (error) {
      if ((error as { code?: unknown }).code === "P2002") return null;
      throw error;
    }
  }
  const crashed =
    row.status === "claimed" &&
    (!row.claimedAt || now.getTime() - row.claimedAt.getTime() > CLAIM_TTL_MS);
  const retry =
    row.status === "failed" &&
    row.attempts < MAX_ATTEMPTS &&
    now.getTime() - row.updatedAt.getTime() >= RETRY_AFTER_MS;
  if (!crashed && !retry) return null;
  // A crash may have happened after the mail left: the same attempt number
  // keeps the same idempotency key, and Resend answers with the first send.
  const attempt = crashed ? Math.max(row.attempts, 1) : row.attempts + 1;
  const taken = await prisma.emailSend.updateMany({
    where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
    data: { status: "claimed", claimedAt: now, attempts: attempt },
  });
  return taken.count === 1 ? { id: row.id, attempt } : null;
}

/**
 * Hourly: tells each person whose trial ends within three days, once, what
 * happens then. A service notice, not the sales mail: see `trial-end.ts`.
 * Behind `trial_end_notice`, off until the owner turns it on.
 */
export async function processTrialEndNotices(
  now: Date = newDate()
): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  const people = await runningTrials(
    { endsBefore: newDate(now.getTime() + NOTICE_BEFORE_MS) },
    now
  );
  for (const person of people) {
    if (noNoticeReason(person, now)) continue;
    if (noticeAt(person, now) > now) continue;
    if (!(await isFeatureEnabled(TRIAL_END_NOTICE, person.userId))) continue;
    const claimed = await claim(person, now);
    if (!claimed) continue;
    try {
      const unsubscribe = unsubscribeUrl(person.userId, "offers");
      const { jobId } = await EmailService.sendEmail({
        to: person.email!,
        ...getTrialEndTemplate({
          name: person.name?.trim().split(/\s+/)[0] || null,
          endsAt: person.trial!.endsAt,
          timeZone: safeTimeZone(person.timeZone).zone,
          unsubscribeUrl: unsubscribe,
        }),
        unsubscribeUrl: unsubscribe,
        replyTo: REPLY_TO,
        idempotencyKey: `${claimed.id}:${claimed.attempt}`,
      });
      await prisma.emailSend.update({
        where: { id: claimed.id },
        // No id means the sender dropped it (suppressed or sandbox since).
        data: jobId
          ? { status: "sent", sentAt: now, resendId: jobId }
          : { status: "skipped", reason: "dropped" },
      });
      if (!jobId) continue;
      // The sales mails read this: whoever got the notice gets no second one.
      await prisma.trialGrant.updateMany({
        where: { userId: person.userId, day11SentAt: null },
        data: { day11SentAt: now },
      });
      result.sent += 1;
    } catch (error) {
      result.failed += 1;
      await prisma.emailSend.updateMany({
        where: { id: claimed.id, status: "claimed" },
        data: { status: "failed", reason: "send-error" },
      });
      logger.error(
        "Trial end notice failed",
        { error: error instanceof Error ? error.message : String(error) },
        LOG_SOURCE
      );
    }
  }
  if (result.sent || result.failed) {
    logger.info("Trial end notices", result, LOG_SOURCE);
  }
  return result;
}

export interface TrialEndNoticePlan {
  /** Trials running now. */
  running: number;
  /** How many would get the notice if the flag went on for everybody now. */
  wouldSend: number;
  /** The same, per UTC day the mail goes out. */
  bySendDay: { day: string; people: number }[];
  /** The same, per UTC day the trial ends. */
  byEndDay: { day: string; people: number }[];
  /** Why the others get none. */
  skipped: Record<string, number>;
  generatedAt: string;
}

/** The dry run: sums only, sends and writes nothing. */
export async function planTrialEndNotices(
  now: Date = newDate()
): Promise<TrialEndNoticePlan> {
  const people = await runningTrials({}, now);
  const sent = new Set(
    (
      await prisma.emailSend.findMany({
        where: {
          ruleKey: TRIAL_END_RULE,
          userId: { in: people.map((person) => person.userId) },
          status: { in: ["sent", "skipped"] },
        },
        select: { userId: true, dedupeKey: true },
      })
    ).map((row) => `${row.userId}|${row.dedupeKey}`)
  );
  const bySend = new Map<string, number>();
  const byEnd = new Map<string, number>();
  const skipped: Record<string, number> = {};
  const add = (map: Map<string, number>, at: Date) => {
    const day = at.toISOString().slice(0, 10);
    map.set(day, (map.get(day) ?? 0) + 1);
  };
  let wouldSend = 0;
  for (const person of people) {
    const reason =
      noNoticeReason(person, now) ??
      (sent.has(`${person.userId}|${dedupe(person)}`)
        ? "already-mailed"
        : null);
    if (reason) {
      skipped[reason] = (skipped[reason] ?? 0) + 1;
      continue;
    }
    wouldSend += 1;
    add(bySend, noticeAt(person, now));
    add(byEnd, person.trial!.endsAt);
  }
  const list = (map: Map<string, number>) =>
    [...map]
      .map(([day, count]) => ({ day, people: count }))
      .sort((a, b) => a.day.localeCompare(b.day));
  return {
    running: people.length,
    wouldSend,
    bySendDay: list(bySend),
    byEndDay: list(byEnd),
    skipped,
    generatedAt: now.toISOString(),
  };
}
