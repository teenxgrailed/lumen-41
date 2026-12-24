/**
 * What `trial_ending_email`, on for everybody, would do with the trials that
 * are running now: eligible, too old, opted out, already mailed, and how many
 * are due within 24 hours. Prints counts only, never an address, a name or an
 * id.
 * Sends nothing and writes nothing: every query runs in a transaction that
 * starts with SET TRANSACTION READ ONLY, and no sending code is in the bundle.
 *
 *   node scripts/trial-mail-dry-run.cjs        (in the production web image)
 *   npm run build:scripts && node dist/scripts/trial-mail-dry-run.cjs
 *
 * Needs DATABASE_URL, and the app's NEXTAUTH_SECRET (the suppression list is
 * keyed with it). The two `...HereSet` values describe the environment the
 * command runs in; the worker is a separate service with its own.
 */
import { planTrialReminders } from "@/services/email-lifecycle/trial-reminder-plan";

import { newDate } from "@/lib/date-utils";
import { operatorPostalAddress } from "@/lib/legal/operator";

import { prisma, readOnly } from "./trial-mail-dry-run-prisma";

export async function main(): Promise<number> {
  if (!process.env.NEXTAUTH_SECRET?.trim()) {
    console.error("NEXTAUTH_SECRET is not set: run where the app runs");
    return 2;
  }
  const now = newDate();
  try {
    const report = await readOnly(async () => ({
      ...(await planTrialReminders(now)),
      olderSender: {
        postalAddressSetHere: Boolean(operatorPostalAddress()),
        /* With its flags off, the older sender mails "your trial has ended"
           to each of these once its postal address is set. An upper bound:
           it still skips people who opted out or bought Pro. */
        endedTrialsNeverMailed: await prisma.trialGrant.count({
          where: {
            userId: { not: null },
            day14SentAt: null,
            endsAt: { lte: now },
          },
        }),
      },
      dryRunVariableHereSet: process.env.EMAIL_PROGRAM_DRY_RUN === "1",
      sendingKeysHereSet: Boolean(
        process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL
      ),
    }));
    console.log(JSON.stringify(report, null, 2));
    return 0;
  } catch (error) {
    // Name and code only: a message can carry values.
    const { name, code } = error as { name?: string; code?: string };
    console.error(
      `trial-mail-dry-run failed: ${name ?? "Error"}${code ? ` ${code}` : ""}`
    );
    return 1;
  }
}

if (require.main === module) {
  void main().then((status) => {
    process.exitCode = status;
  });
}
