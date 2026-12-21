import { type Job, UnrecoverableError } from "bullmq";

import { logger } from "@/lib/logger";
import {
  getMailAccountSyncError,
  pauseMailAccountSync,
  recordMailSyncError,
} from "@/lib/mail-db";
import { ensureImapIdleWatcher } from "@/lib/mail/imap-idle";
import {
  isMailSyncCoolingDown,
  startMailSyncCooldown,
} from "@/lib/mail/rate-limit-cooldown";
import { syncMailAccount } from "@/lib/mail/sync";
import {
  MAIL_SYNC_ERROR_AUTH,
  MAIL_SYNC_ERROR_REJECTED,
  MAIL_SYNC_ERROR_TOKEN,
  classifyMailSyncError,
  isMailRateLimitError,
  summarizeError,
} from "@/lib/mail/sync-failure";
import { removeMailSyncSchedule } from "@/lib/queue/enqueue";
import { type MailSyncJobData, QUEUE_NAMES } from "@/lib/queue/types";
import { safeErrorCode } from "@/lib/sentry/privacy";

const LOG_SOURCE = "MailSyncWorker";

/** No retry. Keeps the cause's code, which Sentry shows as `error_code`. */
function giveUp(cause: unknown) {
  return Object.assign(new UnrecoverableError(summarizeError(cause).reason), {
    code: safeErrorCode(cause),
  });
}

async function pauseAccount(accountId: string, code: string) {
  await pauseMailAccountSync(accountId, code);
  await removeMailSyncSchedule(accountId);
  await logger.warn(
    "Mail sync paused until the account is reconnected",
    { accountId, reason: code },
    LOG_SOURCE
  );
}

/**
 * Sync one mail account. A sign-in that is gone is permanent: the account is
 * flagged (it shows "reconnect"), its repeat job is removed and BullMQ is told
 * not to retry. A missing token or a refused request is only probably
 * permanent, so it needs two failed runs in a row. A provider rate limit
 * starts a cooldown (exponential, jittered, Retry-After honoured) during which
 * the account's runs are skipped; the job ends normally, so BullMQ does not
 * retry it and Sentry hears nothing. Anything else is thrown as before and
 * retried.
 */
export async function processMailSyncJob(job: Job<MailSyncJobData>) {
  const { accountId } = job.data;
  if (await isMailSyncCoolingDown(accountId)) return;
  try {
    await syncMailAccount(accountId);
    await ensureImapIdleWatcher(accountId);
  } catch (error) {
    if (isMailRateLimitError(error)) {
      const retryAfterMs = (error as { retryAfterMs?: number }).retryAfterMs;
      const cooldownMs = await startMailSyncCooldown(accountId, retryAfterMs);
      // One warning per cooldown: runs inside it return above, silently.
      await logger.warn(
        "Mail provider rate limit, backing off",
        {
          accountId,
          reason: summarizeError(error).reason,
          cooldownMinutes:
            cooldownMs === null ? null : Math.round(cooldownMs / 60_000),
        },
        LOG_SOURCE
      );
      return;
    }
    const kind = classifyMailSyncError(error);
    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    if (kind === "auth") {
      await pauseAccount(accountId, MAIL_SYNC_ERROR_AUTH);
      throw giveUp(error);
    }
    if (kind !== "transient" && lastAttempt) {
      const code =
        kind === "rejected" ? MAIL_SYNC_ERROR_REJECTED : MAIL_SYNC_ERROR_TOKEN;
      if ((await getMailAccountSyncError(accountId)) === code) {
        await pauseAccount(accountId, code);
        throw giveUp(error);
      }
      await recordMailSyncError(accountId, code);
    }
    throw error;
  }
}

const REPORT_EVERY_MS = 24 * 60 * 60 * 1_000;
const reportedAt = new Map<string, number>();

/**
 * One Sentry event per mail account per day, only once a run has given up, not
 * one per attempt or per five-minute run. Kept in memory, so a worker restart
 * may report once more. Other queues report every failure as before.
 */
export function shouldReportFailure(
  queue: string,
  job: Job | undefined,
  error: Error,
  now = Date.now()
): boolean {
  if (queue !== QUEUE_NAMES.mailSync || !job) return true;
  const gaveUp =
    error.name === "UnrecoverableError" ||
    job.attemptsMade >= (job.opts.attempts ?? 1);
  if (!gaveUp) return false;
  const { accountId } = job.data as MailSyncJobData;
  const last = reportedAt.get(accountId);
  if (last !== undefined && now - last < REPORT_EVERY_MS) return false;
  reportedAt.set(accountId, now);
  return true;
}

/**
 * What the failed-job handler logs. The logger drops any key named "error" or
 * containing "message", which is why the cause never reached the Log table;
 * these keys survive. The text is scrubbed and cut to 300 characters.
 */
export function describeFailedJob(
  queue: string,
  job: Job | undefined,
  error: unknown
) {
  const summary = summarizeError(error);
  return {
    queue,
    jobId: job?.id ?? "unknown",
    jobName: job?.name ?? "unknown",
    attemptsMade: job?.attemptsMade ?? 0,
    errorName: summary.name,
    reason: summary.reason,
  };
}
