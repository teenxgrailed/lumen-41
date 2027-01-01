import type { Prisma } from "@prisma/client";

import { newDate } from "@/lib/date-utils";
import { onboardingAnswersSchema } from "@/lib/onboarding/answers";
import { FIRST_REPLAN_DEMO_SOURCE } from "@/lib/onboarding/first-replan";
import { ONBOARDING_SOURCE } from "@/lib/onboarding/server";
import { HABIT_TASK_SOURCE } from "@/lib/plan-limits";
import { prisma } from "@/lib/prisma";

import {
  type CohortAssistant,
  assistantFacts,
  computeAssistant,
} from "./cohort-assistant";
import {
  STAGING_USER_NAME,
  internalEmailsFromEnv,
  isInternalAccount,
} from "./internal-accounts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Day 1 is a day after signing up. */
export const COHORT_RETURN_DAYS = [1, 7, 14] as const;

/** When the app began to store each date; older rows were not filled in. */
const STORED_SINCE = {
  onboarding: "2026-10-24",
  lastVisit: "2026-11-03",
} as const;

export interface AdminCohort {
  /** The range of sign-ups, UTC days; `to` is included. */
  from: string;
  to: string;
  signups: number;
  /** Onboarding finished, or skipped in the older `/setup` flow. */
  onboardingDone: number;
  /**
   * People who typed a task of their own inside onboarding, next to the
   * ready-made ones, out of those who finished it with readable answers. Read
   * from the saved answers, so a task renamed or deleted later still counts.
   */
  typedOwnTaskInOnboarding: { people: number; outOf: number };
  /**
   * People with at least one task of their own still in the database, the
   * Trash included. Tasks they imported or asked an assistant for count. Ideas,
   * tasks onboarding wrote, demo and example tasks and tasks that came in by
   * sync do not. A task deleted for good is not seen.
   */
  firstOwnTask: number;
  lastVisit: {
    /**
     * People whose latest visit was at least `day` times 24 hours after they
     * signed up, out of those who signed up that long ago. Only the latest
     * visit is stored, so this says "came back on that day or later".
     */
    cameBack: { day: number; people: number; outOf: number }[];
    /** Latest visits per UTC day, oldest first. */
    byDay: { day: string; people: number }[];
    /** No visit was ever recorded. */
    unknown: number;
  };
  /** What makes these numbers too low for this range, if anything. */
  warnings: string[];
  generatedAt: string;
}

export interface CohortUser {
  id: string;
  createdAt: Date | null;
  lastActiveAt: Date | null;
  onboardingCompletedAt: Date | null;
  userSettings: { onboarding: unknown } | null;
}

const typedSchema = onboardingAnswersSchema.pick({ own: true });

/**
 * Whether the person typed a task of their own, also when it was switched off
 * again before the week was written. Null when there are no answers to read.
 */
export function typedOwnTask(saved: unknown): boolean | null {
  const parsed = typedSchema.safeParse(saved);
  return parsed.success ? parsed.data.own.length > 0 : null;
}

const utcDay = (date: Date) => date.toISOString().slice(0, 10);

/** The sums over one cohort; no account leaves this function. */
export function computeCohort(
  range: { from: string; to: string },
  users: readonly CohortUser[],
  withOwnTask: ReadonlySet<string>,
  now: Date
): AdminCohort {
  const visits = new Map<string, number>();
  let unknown = 0;
  for (const { lastActiveAt } of users) {
    if (!lastActiveAt) {
      unknown += 1;
      continue;
    }
    const day = utcDay(lastActiveAt);
    visits.set(day, (visits.get(day) ?? 0) + 1);
  }
  const typed = users
    .filter((user) => user.onboardingCompletedAt)
    .map((user) => typedOwnTask(user.userSettings?.onboarding));
  const readable = typed.filter((value) => value !== null);
  const unread = typed.length - readable.length;
  return {
    ...range,
    signups: users.length,
    onboardingDone: users.filter((user) => user.onboardingCompletedAt).length,
    typedOwnTaskInOnboarding: {
      people: readable.filter(Boolean).length,
      outOf: readable.length,
    },
    firstOwnTask: users.filter((user) => withOwnTask.has(user.id)).length,
    lastVisit: {
      cameBack: COHORT_RETURN_DAYS.map((day) => {
        const old = users.filter(
          ({ createdAt }) =>
            createdAt && now.getTime() - createdAt.getTime() >= day * DAY_MS
        );
        return {
          day,
          people: old.filter(
            ({ createdAt, lastActiveAt }) =>
              lastActiveAt &&
              lastActiveAt.getTime() - createdAt!.getTime() >= day * DAY_MS
          ).length,
          outOf: old.length,
        };
      }),
      byDay: [...visits]
        .map(([day, people]) => ({ day, people }))
        .sort((a, b) => a.day.localeCompare(b.day)),
      unknown,
    },
    warnings: [
      ...(unread > 0
        ? [
            `typedOwnTaskInOnboarding leaves out ${unread} who finished without saved answers (skipped, or used the older /setup).`,
          ]
        : []),
      ...(readable.length > 0
        ? [
            "typedOwnTaskInOnboarding can be too low: text left in the box without Add is not saved, and a second run or another browser replaces the answers.",
          ]
        : []),
      ...(range.from < STORED_SINCE.onboarding
        ? [
            `Onboarding is stored since about ${STORED_SINCE.onboarding}; earlier finishes are missing.`,
          ]
        : []),
      ...(range.from < STORED_SINCE.lastVisit
        ? [
            `Visits are stored since about ${STORED_SINCE.lastVisit}; people who left before that count as not back.`,
          ]
        : []),
    ],
    generatedAt: now.toISOString(),
  };
}

/** Tasks these people wrote themselves: no samples, demos, imports or repeats. */
export function ownTaskWhere(ids: string[]): Prisma.TaskWhereInput {
  return {
    userId: { in: ids },
    isSample: false,
    // The record of a ticked repeat, not a task somebody wrote.
    recurrenceMasterId: null,
    AND: [
      // The idea sweep turns a stale task into an idea; it was a task.
      { OR: [{ kind: "TASK" }, { ideaSource: "converted" }] },
      {
        OR: [
          { source: null },
          {
            source: {
              notIn: [
                ONBOARDING_SOURCE,
                FIRST_REPLAN_DEMO_SOURCE,
                HABIT_TASK_SOURCE,
              ],
            },
          },
        ],
      },
      // An import and a two-way sync also set `externalTaskId`; only a
      // task that came in by sync has an IMPORTED entry with it.
      {
        OR: [
          { externalTaskId: null },
          { activities: { none: { action: "IMPORTED" } } },
        ],
      },
    ],
  };
}

/**
 * Two yes/no answers about one person for the admin user view, by the cohort's
 * own rules: a task of their own, and an AI client ever connected. No titles,
 * no client names, nothing new is recorded.
 */
export async function getAdminUserStart(
  userId: string
): Promise<{ hasOwnTask: boolean; aiConnected: boolean }> {
  const [task, facts] = await Promise.all([
    prisma.task.findFirst({
      where: ownTaskWhere([userId]),
      select: { id: true },
    }),
    assistantFacts([userId]),
  ]);
  return {
    hasOwnTask: Boolean(task),
    aiConnected: facts.connected.has(userId),
  };
}

/**
 * How far the people who signed up between two UTC days got, as sums only.
 * Reads what is already stored and records nothing. Our own accounts are left
 * out by the same rule as on the Overview (`isInternalAccount`).
 */
export async function getAdminCohort(
  from: string,
  to?: string,
  now: Date = newDate()
): Promise<AdminCohort & { assistant: CohortAssistant }> {
  const last = to ?? utcDay(now);
  const rows = await prisma.user.findMany({
    where: {
      createdAt: {
        gte: newDate(`${from}T00:00:00.000Z`),
        lt: newDate(Date.parse(`${last}T00:00:00.000Z`) + DAY_MS),
      },
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      sandboxKind: true,
      internal: true,
      createdAt: true,
      lastActiveAt: true,
      onboardingCompletedAt: true,
      userSettings: { select: { onboarding: true } },
    },
  });
  const ownerEmails = internalEmailsFromEnv();
  const users = rows.filter(
    (user) =>
      !isInternalAccount(user, ownerEmails) &&
      !(user.email === null && user.name === STAGING_USER_NAME)
  );
  const facts = await assistantFacts(users.map((user) => user.id));
  const own = users.length
    ? await prisma.task.findMany({
        where: ownTaskWhere(users.map((user) => user.id)),
        distinct: ["userId"],
        select: { userId: true },
      })
    : [];
  return {
    ...computeCohort(
      { from, to: last },
      users,
      new Set(own.flatMap(({ userId }) => (userId ? [userId] : []))),
      now
    ),
    assistant: computeAssistant(users, facts, now),
  };
}
