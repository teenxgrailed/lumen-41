import {
  internalEmailsFromEnv,
  isInternalAccount,
} from "@/services/admin/internal-accounts";

import { newDate } from "@/lib/date-utils";
import type { FoundUsRequest } from "@/lib/found-us";
import { prisma } from "@/lib/prisma";

/** How long the row stays on Home after it was first on screen. */
export const FOUND_US_SHOW_MS = 72 * 60 * 60 * 1000;

/**
 * Whether Home may ask this person: signed up after the question shipped,
 * finished setup, no answer or Skip yet, first shown less than three days ago,
 * and not one of ours (demo, reviewer, admin, test addresses).
 */
export async function shouldAskFoundUs(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      role: true,
      internal: true,
      sandboxKind: true,
      onboardingCompletedAt: true,
      sourceAsk: true,
      sourceShownAt: true,
      sourceAnsweredAt: true,
    },
  });
  if (!user?.sourceAsk || !user.onboardingCompletedAt) return false;
  if (user.sourceAnsweredAt) return false;
  const shown = user.sourceShownAt;
  if (shown && newDate().getTime() - shown.getTime() >= FOUND_US_SHOW_MS) {
    return false;
  }
  return !isInternalAccount(user, internalEmailsFromEnv());
}

/**
 * Writes to the signed-in person's own row only. Each field is written once:
 * a second answer, or an answer from an account that is never asked, changes
 * nothing.
 */
export async function recordFoundUs(
  userId: string,
  request: FoundUsRequest
): Promise<void> {
  const now = newDate();
  const open = { id: userId, sourceAsk: true, sourceAnsweredAt: null };
  if (request.action === "seen") {
    await prisma.user.updateMany({
      where: { ...open, sourceShownAt: null },
      data: { sourceShownAt: now },
    });
    return;
  }
  await prisma.user.updateMany({
    where: open,
    data:
      request.action === "answer"
        ? {
            sourceChoice: request.choice,
            sourceText: request.text || null,
            sourceAnsweredAt: now,
          }
        : { sourceAnsweredAt: now },
  });
}
