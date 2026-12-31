import { newDate } from "@/lib/date-utils";
import { FIRST_REPLAN_DEMO_SOURCE } from "@/lib/onboarding/first-replan";
import { ONBOARDING_SOURCE } from "@/lib/onboarding/server";
import { prisma } from "@/lib/prisma";

import { internalEmailsFromEnv, isInternalAccount } from "./internal-accounts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Day 1 is a day after signing up. */
export const COHORT_RETURN_DAYS = [1, 7, 14] as const;

export interface AdminCohort {
  /** The range of sign-ups, UTC days; `to` is included. */
  from: string;
  to: string;
  signups: number;
  /** Onboarding finished (`User.onboardingCompletedAt`). */
  onboardingDone: number;
  /**
   * People with at least one task of their own still in the database, the
   * Trash included. Tasks onboarding wrote, demo and example tasks and tasks
   * synced from another app do not count. A task deleted for good is not seen.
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
  generatedAt: string;
}

export interface CohortUser {
  id: string;
  createdAt: Date | null;
  lastActiveAt: Date | null;
  onboardingCompletedAt: Date | null;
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
  return {
    ...range,
    signups: users.length,
    onboardingDone: users.filter((user) => user.onboardingCompletedAt).length,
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
    generatedAt: now.toISOString(),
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
): Promise<AdminCohort> {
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
      email: true,
      role: true,
      sandboxKind: true,
      internal: true,
      createdAt: true,
      lastActiveAt: true,
      onboardingCompletedAt: true,
    },
  });
  const ownerEmails = internalEmailsFromEnv();
  const users = rows.filter((user) => !isInternalAccount(user, ownerEmails));
  const own = users.length
    ? await prisma.task.findMany({
        where: {
          userId: { in: users.map((user) => user.id) },
          isSample: false,
          externalTaskId: null,
          OR: [
            { source: null },
            {
              source: { notIn: [ONBOARDING_SOURCE, FIRST_REPLAN_DEMO_SOURCE] },
            },
          ],
        },
        distinct: ["userId"],
        select: { userId: true },
      })
    : [];
  return computeCohort(
    { from, to: last },
    users,
    new Set(own.flatMap(({ userId }) => (userId ? [userId] : []))),
    now
  );
}
