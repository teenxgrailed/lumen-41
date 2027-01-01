import { newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

import { internalEmailsFromEnv, isInternalAccount } from "./internal-accounts";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** A session is kept for at most this long (SESSION_MAX_AGE_SECONDS). */
const WINDOW_MS = 30 * DAY_MS;

const WIPED = "auth.unproven_password_wiped";
/** Audit actions written when every session of an account was ended. */
const RESET_ACTIONS = [
  "user.sign_out_everywhere",
  "auth.unproven_password_replaced",
  "auth.unproven_password_reset_on_confirm",
  WIPED,
];

export interface MethodSum {
  methods: number;
  people: number;
  /** Of the people, how many are our own, QA or sandbox accounts. */
  ours: number;
}

export interface AdminSignInMethods {
  /** Provider sign-in methods stored now, and those without a readable date. */
  total: number;
  withoutDate: number;
  /** Added within 30 days after a session reset whose date is stored. */
  afterReset: MethodSum;
  /**
   * Added more than a day after sign-up by people with a session reset whose
   * date is not stored, and not in `afterReset`.
   */
  resetDateUnknown: MethodSum;
  /** Added to a password account before its address was confirmed. */
  beforeConfirmation: MethodSum;
  /**
   * Held now by accounts with an address that is not confirmed yet. Confirming
   * it from another browser, or a password reset, starts these over.
   */
  onUnconfirmed: MethodSum;
  notes: string[];
  generatedAt: string;
}

export interface MethodUser {
  id: string;
  createdAt: Date | null;
  hasEmail: boolean;
  emailVerified: Date | null;
  sessionVersion: number;
  ours: boolean;
  accounts: { id: string; provider: string }[];
}

export interface SessionReset {
  userId: string;
  at: Date;
  /** The provider that caused this reset is added right after it. */
  byProvider?: boolean;
}

/**
 * When a row was made, read from its cuid: "c", then the time in milliseconds
 * in base 36 (eight characters until 2059). Null for any other id.
 */
export function cuidDate(id: string, now: Date): Date | null {
  if (!/^c[0-9a-z]{24}$/.test(id)) return null;
  const ms = parseInt(id.slice(1, 9), 36);
  // Before Needt, or in the future: not a time.
  if (ms < Date.UTC(2025, 0, 1) || ms > now.getTime() + DAY_MS) return null;
  return newDate(ms);
}

/** The sums; no account leaves this function. */
export function computeSignInMethods(
  users: readonly MethodUser[],
  resets: readonly SessionReset[],
  now: Date
): AdminSignInMethods {
  const byUser = new Map<string, SessionReset[]>();
  for (const reset of resets) {
    byUser.set(reset.userId, [...(byUser.get(reset.userId) ?? []), reset]);
  }
  const sum = (): MethodSum => ({ methods: 0, people: 0, ours: 0 });
  const afterReset = sum();
  const resetDateUnknown = sum();
  const beforeConfirmation = sum();
  const onUnconfirmed = sum();
  const add = (to: MethodSum, user: MethodUser, methods: number) => {
    if (!methods) return;
    to.methods += methods;
    to.people += 1;
    if (user.ours) to.ours += 1;
  };
  let total = 0;
  let withoutDate = 0;

  for (const user of users) {
    const linked = user.accounts.filter((a) => a.provider !== "credentials");
    total += linked.length;
    const dates = linked.flatMap(({ id }) => cuidDate(id, now) ?? []);
    withoutDate += linked.length - dates.length;

    if (user.hasEmail && !user.emailVerified) {
      add(onUnconfirmed, user, linked.length);
    }

    const known = byUser.get(user.id) ?? [];
    const follows = (added: Date) =>
      known.some(({ at, byProvider }) => {
        const since = added.getTime() - at.getTime();
        return since > (byProvider ? MINUTE_MS : 0) && since <= WINDOW_MS;
      });
    add(afterReset, user, dates.filter(follows).length);

    if (user.sessionVersion > known.length) {
      const later = dates.filter(
        (added) =>
          !follows(added) &&
          (!user.createdAt ||
            added.getTime() - user.createdAt.getTime() > DAY_MS)
      );
      add(resetDateUnknown, user, later.length);
    }

    const password = user.accounts.find((a) => a.provider === "credentials");
    const passwordAt = password && cuidDate(password.id, now);
    const { emailVerified } = user;
    if (passwordAt && emailVerified) {
      const early = dates.filter(
        (added) => added > passwordAt && added < emailVerified
      );
      add(beforeConfirmation, user, early.length);
    }
  }

  return {
    total,
    withoutDate,
    afterReset,
    resetDateUnknown,
    beforeConfirmation,
    onUnconfirmed,
    notes: [
      "afterReset, resetDateUnknown and beforeConfirmation are upper bounds: methods people added themselves are in them. onUnconfirmed is exact.",
      "Methods removed since and deleted accounts are not in any number.",
      ...(withoutDate > 0
        ? ["Methods without a date are only in total and withoutDate."]
        : []),
    ],
    generatedAt: now.toISOString(),
  };
}

/** Reads what the sums need. Never a token, an address or a provider id out. */
export async function getAdminSignInMethods(
  now: Date = newDate()
): Promise<AdminSignInMethods> {
  const [rows, passwordResets, audits] = await Promise.all([
    prisma.user.findMany({
      where: { accounts: { some: { provider: { not: "credentials" } } } },
      select: {
        id: true,
        email: true,
        role: true,
        sandboxKind: true,
        internal: true,
        createdAt: true,
        emailVerified: true,
        sessionVersion: true,
        accounts: { select: { id: true, provider: true } },
      },
    }),
    prisma.passwordReset.findMany({
      where: { usedAt: { not: null } },
      select: { userId: true, usedAt: true },
    }),
    prisma.adminAuditLog.findMany({
      where: { action: { in: RESET_ACTIONS }, targetUserId: { not: null } },
      select: { targetUserId: true, action: true, createdAt: true },
    }),
  ]);
  const ownerEmails = internalEmailsFromEnv();
  return computeSignInMethods(
    rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt,
      hasEmail: Boolean(row.email),
      emailVerified: row.emailVerified,
      sessionVersion: row.sessionVersion,
      ours: isInternalAccount(row, ownerEmails),
      accounts: row.accounts,
    })),
    [
      ...passwordResets.flatMap(({ userId, usedAt }) =>
        usedAt ? [{ userId, at: usedAt }] : []
      ),
      ...audits.flatMap(({ targetUserId, action, createdAt }) =>
        targetUserId
          ? [
              {
                userId: targetUserId,
                at: createdAt,
                byProvider: action === WIPED,
              },
            ]
          : []
      ),
    ],
    now
  );
}
