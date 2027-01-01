import { newDate } from "@/lib/date-utils";
import { FOUND_US_IDS, type FoundUsChoice } from "@/lib/found-us";
import { prisma } from "@/lib/prisma";

import { internalEmailsFromEnv, isInternalAccount } from "./internal-accounts";

/**
 * Answers to "Where did you find Needt?" from accounts made since `from` (a
 * UTC day) that finished setup. Counts, and the free texts as a bare list in
 * alphabetical order: no name, address, id or date goes with a text.
 */
export async function getAdminFoundUs(
  from: string,
  exclude: string[] = []
): Promise<{
  accounts: number;
  choices: Record<FoundUsChoice, number>;
  skipped: number;
  notAnswered: number;
  /** Of `notAnswered`, how many had the question on screen. */
  notAnsweredSeen: number;
  texts: string[];
}> {
  const users = await prisma.user.findMany({
    where: {
      sourceAsk: true,
      onboardingCompletedAt: { not: null },
      createdAt: { gte: newDate(`${from}T00:00:00.000Z`) },
      ...(exclude.length ? { id: { notIn: exclude } } : {}),
    },
    select: {
      email: true,
      role: true,
      internal: true,
      sandboxKind: true,
      sourceShownAt: true,
      sourceChoice: true,
      sourceText: true,
      sourceAnsweredAt: true,
    },
  });
  const ownerEmails = internalEmailsFromEnv();
  const choices = Object.fromEntries(
    FOUND_US_IDS.map((id) => [id, 0])
  ) as Record<FoundUsChoice, number>;
  const texts: string[] = [];
  let accounts = 0;
  let skipped = 0;
  let notAnswered = 0;
  let notAnsweredSeen = 0;
  for (const user of users) {
    if (isInternalAccount(user, ownerEmails)) continue;
    accounts += 1;
    if (!user.sourceAnsweredAt) {
      notAnswered += 1;
      if (user.sourceShownAt) notAnsweredSeen += 1;
    } else if (!user.sourceChoice) {
      skipped += 1;
    } else if (user.sourceChoice in choices) {
      choices[user.sourceChoice as FoundUsChoice] += 1;
    }
    // An address typed into the box stays out of the list.
    const text = user.sourceText?.replace(/\S+@\S+/g, "[address]");
    if (text) texts.push(text);
  }
  texts.sort((a, b) => a.localeCompare(b));
  return { accounts, choices, skipped, notAnswered, notAnsweredSeen, texts };
}
