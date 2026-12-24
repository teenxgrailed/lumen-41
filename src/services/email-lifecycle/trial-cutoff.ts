import { TRIAL_ENDING_EMAIL } from "@/lib/feature-flags-keys";
import { prisma } from "@/lib/prisma";

/**
 * The cut-off of the trial reminder: the moment `trial_ending_email` was last
 * turned on, from the history the admin feature-flag API writes with the
 * change itself. No record (for example a row switched on by a script) means
 * no cut-off, and nobody is mailed.
 */
export async function readTrialReminderCutoff(): Promise<{
  flagOn: boolean;
  since: Date | null;
}> {
  const flag = await prisma.featureFlag.findUnique({
    where: { key: TRIAL_ENDING_EMAIL },
    select: { enabled: true },
  });
  if (!flag?.enabled) return { flagOn: false, since: null };
  const changes = await prisma.featureFlagChange.findMany({
    where: { flagKey: TRIAL_ENDING_EMAIL },
    orderBy: { createdAt: "desc" },
    select: { before: true, after: true, createdAt: true },
  });
  const enabledIn = (value: unknown) =>
    (value as { enabled?: unknown } | null)?.enabled;
  /* The newest change of `enabled` itself; rollout edits and a person's
     overrides leave it alone. */
  const last = changes.find(
    (change) =>
      typeof enabledIn(change.after) === "boolean" &&
      enabledIn(change.after) !== enabledIn(change.before)
  );
  return {
    flagOn: true,
    since: last && enabledIn(last.after) === true ? last.createdAt : null,
  };
}
