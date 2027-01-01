import { retryBillingCancel } from "@/services/account/account-billing";
import {
  finalizeAccountDeletion,
  finalizeDueAccountDeletions,
} from "@/services/account/account-deletion";
import {
  expireAccountExports,
  processAccountExport,
} from "@/services/account/account-export";
import { deleteExpiredReauthentications } from "@/services/account/account-reauthentication";
import { RECURRENCE_SWEEP_INTERVAL_MS } from "@/services/agent-hub/constants";
import { spawnDueRecurrences } from "@/services/agent-hub/recurrences";
import {
  processWebhookDelivery,
  sweepPendingDeliveries,
} from "@/services/agent-hub/webhooks";
import { syncBugReportToGithub } from "@/services/bug-reports/bug-report-service";
import { sweepDailyAgentHealth } from "@/services/daily-agent/alerts";
import { sweepSomeday } from "@/services/day-plan/someday";
import { runDayPlanTouchSweep } from "@/services/day-plan/touches";
import { runEasyStartBackfill } from "@/services/easy-start/backfill";
import { simplifyTask } from "@/services/easy-start/service";
import { runEasyStartSweep } from "@/services/easy-start/sweep";
import { sendDueBroadcasts } from "@/services/email-broadcasts/send";
import {
  applySunset,
  processGiftEmails,
  runEmailSweep,
} from "@/services/email-lifecycle/engine";
import { deliverFocusEnded } from "@/services/focus/focus-end-notification";
import { expireProGifts } from "@/services/gifts/gifts";
import { runHabitEveningPush } from "@/services/habits/evening-push";
import { runHabitPresenceSweep } from "@/services/habits/presence-sweep";
import { runIdeaSweep } from "@/services/ideas/sweep";
import {
  processImportRun,
  sweepStuckImportRuns,
} from "@/services/imports/runner";
import {
  deliverActivityPushes,
  deliverDailyDigests,
} from "@/services/notifications/digest";
import { deliverNudgePushes } from "@/services/nudges/nudge-push";
import { generateProactiveNudges } from "@/services/nudges/proactive-assist";
import { cleanupOAuth } from "@/services/oauth/cleanup";
import { runDailyCleanup } from "@/services/operations/cleanup";
import { collectOperationsHealth } from "@/services/operations/health";
import {
  pruneAgentActionLog,
  pruneOrphanTrialGrants,
  purgeExpiredTrash,
} from "@/services/ops/retention";
import { syncPinterestBoards } from "@/services/pinterest/import";
import { pruneStaleNativePushTokens } from "@/services/push/apns";
import {
  deliverTaskReminder,
  findDueReminderIds,
} from "@/services/reminders/reminder-delivery";
import { resetSandboxAccounts } from "@/services/sandbox/sandbox-service";
import { scheduleAllTasksForUser } from "@/services/scheduling/TaskSchedulingService";
import { executeSchedulingRun } from "@/services/scheduling/runs";
import { processStudentRechecks } from "@/services/students/student-recheck";
import { processTrialEndNotices } from "@/services/trials/trial-end-notice";
import { processTrialLifecycle } from "@/services/trials/trial-lifecycle";
import {
  CALDAV_SYNC_INTERVAL_MS,
  sweepCalDavFeeds,
} from "@/worker/caldav-sweep";
import { sweepChannelRows } from "@/worker/channel-update-cleanup";
import { startExternalHeartbeat } from "@/worker/external-heartbeat";
import {
  STALE_FEED_SWEEP_INTERVAL_MS,
  sweepStaleFeeds,
} from "@/worker/feed-sweep";
import { syncFeedByType } from "@/worker/feed-sync";
import {
  startWorkerHealthServer,
  stopWorkerHealthServer,
} from "@/worker/health-server";
import { startWorkerTick } from "@/worker/liveness";
import {
  describeFailedJob,
  processMailSyncJob,
  shouldReportFailure,
} from "@/worker/mail-sync";
import { runWorkerStartupChecks } from "@/worker/startup";
import {
  STALE_TASK_MAPPING_SWEEP_INTERVAL_MS,
  sweepStaleTaskMappings,
} from "@/worker/task-mapping-sweep";
import { syncTaskMapping } from "@/worker/task-mapping-sync";
import * as Sentry from "@sentry/node";
import { ConnectionOptions, Job, Worker } from "bullmq";
import { randomUUID } from "node:crypto";

import {
  getCalendarFeedForSync,
  recordCalendarFeedSyncFailure,
} from "@/lib/calendar-db";
import { renewCalendarWebhooks } from "@/lib/calendar-webhooks/renew";
import { sweepPaidCheckouts } from "@/lib/creem/checkout-sweep";
import { reconcileLifetimeCheckoutReservations } from "@/lib/creem/lifetime-reconciliation";
import { retryPendingCreemCancels } from "@/lib/creem/pending-cancel";
import { newDate } from "@/lib/date-utils";
import {
  isGitBuildSha,
  requireProductionBuildSha,
} from "@/lib/health/build-sha";
import {
  type ReleaseHealthRedis,
  WORKER_RELEASE_HEARTBEAT_INTERVAL_MS,
  recordWorkerReleaseHeartbeat,
  removeWorkerReleaseHeartbeat,
} from "@/lib/health/worker-release";
import { logger } from "@/lib/logger";
import { listActiveMailAccountIds } from "@/lib/mail-db";
import {
  closeImapIdleWatchers,
  startImapIdleWatchers,
} from "@/lib/mail/imap-idle";
import {
  closeRedisConnection,
  getRedisConnection,
} from "@/lib/queue/connection";
import {
  enqueueReminderDelivery,
  enqueueReschedule,
  enqueueWebhookRenew,
  ensureMailSyncSchedule,
} from "@/lib/queue/enqueue";
import {
  closeQueues,
  getAccountLifecycleQueue,
  getBugReportSyncQueue,
  getCalendarSyncQueue,
  getEmailLifecycleQueue,
  getHubRecurrenceQueue,
  getHubWebhookQueue,
  getImportQueue,
  getLifetimeCheckoutReconciliationQueue,
  getNudgeQueue,
  getOAuthCleanupQueue,
  getReminderQueue,
  getRescheduleQueue,
  getTrialQueue,
  getWebhookRenewQueue,
} from "@/lib/queue/queues";
import { deferTrailingJob } from "@/lib/queue/trailing";
import {
  AccountLifecycleJobData,
  BugReportSyncJobData,
  CalendarSyncJobData,
  EmailLifecycleJobData,
  FocusJobData,
  HubRecurrenceJobData,
  HubWebhookJobData,
  ImportJobData,
  LifetimeCheckoutReconciliationJobData,
  MailSyncJobData,
  NudgeJobData,
  type OAuthCleanupJobData,
  QUEUE_NAMES,
  ReminderJobData,
  RescheduleJobData,
  TrialJobData,
  WebhookRenewJobData,
} from "@/lib/queue/types";
import { publishRealtimeEvent } from "@/lib/realtime/publish";
import {
  dropSentryBreadcrumb,
  scrubSentryEvent,
  scrubSentrySpan,
} from "@/lib/sentry/privacy";
import { repushDirtyBlocks } from "@/lib/task-block-push";
import { hashLegacyTrialEmailKeys } from "@/lib/trials/trial-service";

const LOG_SOURCE = "NeedtWorker";
const WEBHOOK_RENEW_INTERVAL_MS = 6 * 60 * 60 * 1_000;
let workerHealthServer: Awaited<
  ReturnType<typeof startWorkerHealthServer>
> | null = null;
let releaseHeartbeatInterval: ReturnType<typeof setInterval> | null = null;
let releaseHeartbeatRefresh: Promise<void> | null = null;
let releaseHeartbeatRedis: ReleaseHealthRedis | null = null;
let externalHeartbeatInterval: ReturnType<typeof setInterval> | null = null;
let workerTickInterval: ReturnType<typeof setInterval> | null = null;

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.SENTRY_ENVIRONMENT,
    release: process.env.NEEDT_BUILD_SHA,
    initialScope: { tags: { service: "worker" } },
    tracesSampleRate: 0.02,
    sendDefaultPii: false,
    beforeBreadcrumb: dropSentryBreadcrumb,
    beforeSend: scrubSentryEvent,
    beforeSendTransaction: () => null,
    beforeSendSpan: scrubSentrySpan,
  });
}

const BUILD_SHA = requireProductionBuildSha();
const WORKER_RELEASE_HEARTBEAT_VALUE = `${newDate().toISOString()}:${randomUUID()}`;

async function processCalendarSync(
  job: Job<CalendarSyncJobData>,
  token?: string
) {
  await deferTrailingJob(job, token, getCalendarSyncQueue());
  if (job.data.taskMappingId) {
    await syncTaskMapping(job.data.taskMappingId);
    return;
  }
  if (!job.data.feedId) {
    if (job.data.kind === "task-stale-sweep") {
      const queued = await sweepStaleTaskMappings();
      await logger.info("Queued stale task list syncs", { queued }, LOG_SOURCE);
      return;
    }
    if (job.data.kind === "stale-sweep") {
      const queued = await sweepStaleFeeds();
      await logger.info("Queued stale feed syncs", { queued }, LOG_SOURCE);
      return;
    }
    const queued = await sweepCalDavFeeds();
    await logger.info("Queued CalDAV feed syncs", { queued }, LOG_SOURCE);
    return;
  }
  const feed = await getCalendarFeedForSync(job.data.feedId);
  if (!feed || !feed.enabled) {
    await logger.info(
      "Skipping unavailable or disabled calendar feed",
      { feedId: job.data.feedId },
      LOG_SOURCE
    );
    return;
  }
  if (!feed.userId || !feed.url || !feed.account) {
    const failure = new Error(
      "Calendar feed is missing user, URL, or account data."
    );
    await recordCalendarFeedSyncFailure(feed.id, failure);
    throw failure;
  }

  try {
    await syncFeedByType({
      ...feed,
      userId: feed.userId,
      url: feed.url,
      account: feed.account,
    });

    await publishRealtimeEvent(feed.userId, "calendar-updated", {
      feedId: feed.id,
    });
    await enqueueReschedule(feed.userId);
  } catch (error) {
    // Records the error, the attempt and the backoff; a failure already
    // recorded further down (Google) is not counted twice.
    await recordCalendarFeedSyncFailure(feed.id, error);
    throw error;
  }
}

async function processReschedule(job: Job<RescheduleJobData>, token?: string) {
  await deferTrailingJob(job, token, getRescheduleQueue());
  if (job.data.runId) {
    await executeSchedulingRun(job.data.runId);
  } else {
    await scheduleAllTasksForUser(job.data.userId);
    // A run started from the API does this itself (`executeSchedulingRun`).
    await repushDirtyBlocks(job.data.userId);
  }
  await publishRealtimeEvent(job.data.userId, "tasks-updated");
}

async function processWebhookRenew(job: Job<WebhookRenewJobData>) {
  await renewCalendarWebhooks(job.data);
}

async function processBugReportSync(job: Job<BugReportSyncJobData>) {
  await syncBugReportToGithub(job.data.reportId);
}

async function processReminder(job: Job<ReminderJobData>) {
  if (job.data.kind === "deliver") {
    await deliverTaskReminder(job.data.reminderId);
    return;
  }
  if (job.data.kind === "digest") {
    await pruneStaleNativePushTokens();
    await deliverDailyDigests();
    return;
  }
  if (job.data.kind === "activity") {
    await deliverActivityPushes();
    return;
  }
  if (job.data.kind === "habits") {
    await runHabitPresenceSweep();
    return;
  }
  if (job.data.kind === "habit-evening") {
    await runHabitEveningPush();
    return;
  }
  if (job.data.kind === "day-plan-touch") {
    // One flag row read while `day_plan` is off for everybody.
    await runDayPlanTouchSweep();
    return;
  }
  if (job.data.kind === "easy-start-create") {
    // A no-op while `always_easy_start` or the person's setting is off.
    await simplifyTask({ taskId: job.data.taskId, reason: "create" });
    return;
  }
  if (job.data.kind === "easy-start-sweep") {
    // One flag row read while the kill switch is off.
    await runEasyStartSweep();
    return;
  }
  if (job.data.kind === "idea-sweep") {
    // One flag row read while `idea_cards` is off. A task that becomes an idea
    // leaves easy start's candidate set (it reads kind TASK), so whichever
    // sweep runs first, an idea is never rewritten.
    await runIdeaSweep();
    return;
  }
  if (job.data.kind === "easy-start-backfill") {
    // Existing open tasks with no entry, a small batch per person per run.
    await runEasyStartBackfill();
    return;
  }
  if (job.data.kind === "someday-sweep") {
    // A no-op while `someday_sweep` is off (it ships off until the launch
    // migration); `day_plan` is the kill switch on top.
    await sweepSomeday();
    return;
  }
  if (job.data.kind === "channel-update-cleanup") {
    await sweepChannelRows();
    return;
  }
  const reminderIds = await findDueReminderIds();
  await Promise.all(
    reminderIds.map((reminderId) => enqueueReminderDelivery(reminderId))
  );
}

async function processFocus(job: Job<FocusJobData>) {
  const result = await deliverFocusEnded(job.data.sessionId);
  await logger.info(
    "Focus ended job finished",
    { sessionId: job.data.sessionId, ...result },
    LOG_SOURCE
  );
}

async function processHubRecurrences() {
  await spawnDueRecurrences();
  // Daily agent health is read from the occurrences just opened or expired.
  await sweepDailyAgentHealth();
}

async function processNudges() {
  await generateProactiveNudges();
  await deliverNudgePushes();
}

async function processLifetimeCheckoutReconciliation() {
  await reconcileLifetimeCheckoutReservations();
  // Pro checkouts that were paid while no webhook got through.
  await sweepPaidCheckouts();
  // Pro subscriptions superseded by Lifetime whose Creem cancel has not landed.
  await retryPendingCreemCancels();
}

async function processOAuthCleanup() {
  await cleanupOAuth();
}

async function processTrials(job: Job<TrialJobData>) {
  if (job.data.kind === "student-recheck") {
    await processStudentRechecks();
    return;
  }
  try {
    await hashLegacyTrialEmailKeys();
  } catch (error) {
    await logger.error(
      "Could not hash legacy trial email keys",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
  }
  try {
    await processTrialEndNotices();
  } catch (error) {
    await logger.error(
      "Trial end notices failed",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
  }
  await processTrialLifecycle();
}

async function processAccountLifecycle(job: Job<AccountLifecycleJobData>) {
  if (job.data.kind === "export") {
    await processAccountExport(job.data.requestId);
    return;
  }
  if (job.data.kind === "delete") {
    await finalizeAccountDeletion(job.data.requestId);
    return;
  }
  if (job.data.kind === "cancel-billing") {
    await retryBillingCancel(
      job.data.creemSubscriptionId,
      (job.opts.attempts ?? 1) - (job.attemptsMade + 1)
    );
    return;
  }
  if (job.data.kind === "sandbox-reset") {
    const result = await resetSandboxAccounts();
    await logger.info(
      "Sandbox reset pass",
      {
        enabled: result.enabled,
        reset: result.reset.length,
        failed: result.failed,
      },
      LOG_SOURCE
    );
    return;
  }
  if (job.data.kind === "cleanup") {
    await runDailyCleanup();
    return;
  }
  await expireAccountExports();
  await deleteExpiredReauthentications();
  await finalizeDueAccountDeletions();
  await pruneAgentActionLog();
  await pruneOrphanTrialGrants();
  await purgeExpiredTrash();
  try {
    await syncPinterestBoards();
  } catch (error) {
    await logger.error(
      "Pinterest sync pass failed",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
  }
}

async function processHubWebhooks(job: Job<HubWebhookJobData>) {
  if (job.data.kind === "sweep") {
    const { requeued, pruned } = await sweepPendingDeliveries();
    if (requeued > 0 || pruned > 0) {
      await logger.info("Hub webhook sweep", { requeued, pruned }, LOG_SOURCE);
    }
    return;
  }
  await processWebhookDelivery(job.data.deliveryId);
}

async function processEmailLifecycle(job: Job<EmailLifecycleJobData>) {
  if (job.data.kind === "gifts") {
    await expireProGifts();
    await processGiftEmails();
    return;
  }
  if (job.data.kind === "broadcasts") {
    await sendDueBroadcasts();
    return;
  }
  const summary = await runEmailSweep();
  await applySunset();
  await logger.info(
    "Email lifecycle sweep",
    { ...summary, skipped: JSON.stringify(summary.skipped) },
    LOG_SOURCE
  );
}

async function processImport(job: Job<ImportJobData>) {
  if ("importRunId" in job.data) {
    await processImportRun(job.data.importRunId);
    return;
  }
  await sweepStuckImportRuns();
}

// BullMQ and the app can resolve distinct compatible ioredis patch versions,
// so bridge their nominal types at this boundary.
const connection = getRedisConnection() as unknown as ConnectionOptions;
const workers = [
  new Worker<CalendarSyncJobData>(
    QUEUE_NAMES.calendarSync,
    processCalendarSync,
    { connection, concurrency: 3 }
  ),
  new Worker<RescheduleJobData>(QUEUE_NAMES.reschedule, processReschedule, {
    connection,
    concurrency: 2,
  }),
  new Worker<WebhookRenewJobData>(
    QUEUE_NAMES.webhookRenew,
    processWebhookRenew,
    { connection, concurrency: 1 }
  ),
  new Worker<MailSyncJobData>(QUEUE_NAMES.mailSync, processMailSyncJob, {
    connection,
    concurrency: 3,
  }),
  new Worker<BugReportSyncJobData>(
    QUEUE_NAMES.bugReportSync,
    processBugReportSync,
    {
      connection,
      concurrency: 1,
    }
  ),
  new Worker<ReminderJobData>(QUEUE_NAMES.reminders, processReminder, {
    connection,
    concurrency: 5,
  }),
  new Worker<FocusJobData>(QUEUE_NAMES.focus, processFocus, {
    connection,
    concurrency: 5,
  }),
  new Worker<NudgeJobData>(QUEUE_NAMES.nudges, processNudges, {
    connection,
    concurrency: 1,
  }),
  new Worker<HubRecurrenceJobData>(
    QUEUE_NAMES.hubRecurrence,
    processHubRecurrences,
    { connection, concurrency: 1 }
  ),
  new Worker<LifetimeCheckoutReconciliationJobData>(
    QUEUE_NAMES.lifetimeCheckoutReconciliation,
    processLifetimeCheckoutReconciliation,
    { connection, concurrency: 1 }
  ),
  new Worker<TrialJobData>(QUEUE_NAMES.trials, processTrials, {
    connection,
    concurrency: 1,
  }),
  new Worker<OAuthCleanupJobData>(
    QUEUE_NAMES.oauthCleanup,
    processOAuthCleanup,
    { connection, concurrency: 1 }
  ),
  new Worker<AccountLifecycleJobData>(
    QUEUE_NAMES.accountLifecycle,
    processAccountLifecycle,
    { connection, concurrency: 1 }
  ),
  new Worker<EmailLifecycleJobData>(
    QUEUE_NAMES.emailLifecycle,
    processEmailLifecycle,
    { connection, concurrency: 1 }
  ),
  new Worker<HubWebhookJobData>(QUEUE_NAMES.hubWebhooks, processHubWebhooks, {
    connection,
    concurrency: 5,
  }),
  // One import at a time: a full Todoist account is thousands of writes.
  new Worker<ImportJobData>(QUEUE_NAMES.imports, processImport, {
    connection,
    concurrency: 1,
  }),
];

for (const worker of workers) {
  worker.on("failed", (job, error) => {
    if (!shouldReportFailure(worker.name, job, error)) return;
    Sentry.withScope((scope) => {
      scope.setTag("queue", worker.name);
      if (job?.id) scope.setTag("jobId", job.id);
      Sentry.captureException(error);
    });
  });
}

for (const worker of workers) {
  worker.on("failed", (job, error) => {
    void logger.error(
      "Background job failed",
      describeFailedJob(worker.name, job, error),
      LOG_SOURCE
    );
  });
}

export async function start(): Promise<void> {
  // Listen first. Everything below talks to Redis and Postgres and can take
  // a while on a cold host; a health check that cannot connect until all of
  // it finishes reads as a dead container and gets it restarted mid-start.
  // Release readiness is still proven by the Redis heartbeat, not this port.
  workerHealthServer = await startWorkerHealthServer({ liveness: {} });
  // Ticks from here on, so the health check sees the worker while the slower
  // startup checks below run.
  workerTickInterval = startWorkerTick();
  await runWorkerStartupChecks();
  if (isGitBuildSha(BUILD_SHA)) {
    releaseHeartbeatRedis =
      getRedisConnection() as unknown as ReleaseHealthRedis;
    await recordWorkerReleaseHeartbeat(
      releaseHeartbeatRedis,
      BUILD_SHA,
      WORKER_RELEASE_HEARTBEAT_VALUE
    );
    releaseHeartbeatInterval = setInterval(() => {
      if (releaseHeartbeatRefresh || !releaseHeartbeatRedis) return;
      releaseHeartbeatRefresh = recordWorkerReleaseHeartbeat(
        releaseHeartbeatRedis,
        BUILD_SHA,
        WORKER_RELEASE_HEARTBEAT_VALUE
      )
        .catch(async (error) => {
          Sentry.captureException(error);
          await logger.error(
            "Worker release heartbeat failed",
            { error: error instanceof Error ? error.message : String(error) },
            LOG_SOURCE
          );
        })
        .finally(() => {
          releaseHeartbeatRefresh = null;
        });
    }, WORKER_RELEASE_HEARTBEAT_INTERVAL_MS);
    releaseHeartbeatInterval.unref();
  }
  externalHeartbeatInterval = startExternalHeartbeat(
    WORKER_RELEASE_HEARTBEAT_INTERVAL_MS
  );
  await getWebhookRenewQueue().upsertJobScheduler(
    "calendar-webhook-renewal",
    { every: WEBHOOK_RENEW_INTERVAL_MS },
    { name: "renew-webhooks", data: {} }
  );
  await enqueueWebhookRenew();
  await getCalendarSyncQueue().upsertJobScheduler(
    "caldav-sync-sweep",
    { every: CALDAV_SYNC_INTERVAL_MS },
    { name: "sweep-caldav", data: { kind: "sweep" } }
  );
  await getCalendarSyncQueue().upsertJobScheduler(
    "stale-feed-sweep",
    { every: STALE_FEED_SWEEP_INTERVAL_MS },
    { name: "sweep-stale-feeds", data: { kind: "stale-sweep" } }
  );
  await getCalendarSyncQueue().upsertJobScheduler(
    "stale-task-mapping-sweep",
    { every: STALE_TASK_MAPPING_SWEEP_INTERVAL_MS },
    { name: "sweep-stale-task-mappings", data: { kind: "task-stale-sweep" } }
  );
  await getBugReportSyncQueue().upsertJobScheduler(
    "bug-report-retry",
    { every: 30 * 60 * 1_000 },
    { name: "retry-unsynced-reports", data: {} }
  );
  await getReminderQueue().upsertJobScheduler(
    "task-reminder-sweep",
    { every: 60_000 },
    { name: "sweep-reminders", data: { kind: "sweep" } }
  );
  await getReminderQueue().upsertJobScheduler(
    "notification-digest-sweep",
    { every: 5 * 60_000 },
    { name: "sweep-digests", data: { kind: "digest" } }
  );
  await getReminderQueue().upsertJobScheduler(
    "notification-activity-push-sweep",
    { every: 2 * 60_000 },
    { name: "sweep-activity-pushes", data: { kind: "activity" } }
  );
  await getReminderQueue().upsertJobScheduler(
    "habit-presence-sweep",
    { every: 5 * 60_000 },
    { name: "sweep-habit-presence", data: { kind: "habits" } }
  );
  // Every 5 minutes: each person's 20:00 is a different instant, and the
  // sweep itself decides who is inside the window. Flag off = one row read.
  await getReminderQueue().upsertJobScheduler(
    "habit-evening-push-sweep",
    { every: 5 * 60_000 },
    { name: "sweep-habit-evening", data: { kind: "habit-evening" } }
  );
  // Every 5 minutes: the morning and evening touches are due in a 5-minute
  // window of each person's own clock; the sweep decides who is inside it.
  await getReminderQueue().upsertJobScheduler(
    "day-plan-touch-sweep",
    { every: 5 * 60_000 },
    { name: "sweep-day-plan-touch", data: { kind: "day-plan-touch" } }
  );
  // Every 30 minutes: stuck tasks made smaller, overloaded days eased. The
  // sweep reads one flag row while `always_easy_start` is off.
  await getReminderQueue().upsertJobScheduler(
    "easy-start-sweep",
    { every: 30 * 60_000 },
    { name: "sweep-easy-start", data: { kind: "easy-start-sweep" } }
  );
  // Every 15 minutes: open tasks that are really ideas (read the news, watch a
  // breakdown) move to Ideas, at most 5 per person per run, each with Undo. The
  // sweep reads one flag row while `idea_cards` is off.
  await getReminderQueue().upsertJobScheduler(
    "idea-sweep",
    { every: 15 * 60_000 },
    { name: "sweep-ideas", data: { kind: "idea-sweep" } }
  );
  // Every 3 hours: a small batch of existing tasks with no entry gets one
  // (the backfill). The run reads one flag row while the kill switch is off.
  await getReminderQueue().upsertJobScheduler(
    "easy-start-backfill",
    { every: 3 * 60 * 60_000 },
    { name: "backfill-easy-start", data: { kind: "easy-start-backfill" } }
  );
  // Daily at 03:00 UTC. Registered always; the sweep itself checks both flags,
  // so with `someday_sweep` off it reads two flag rows and returns.
  await getReminderQueue().upsertJobScheduler(
    "someday-sweep",
    { pattern: "0 3 * * *", tz: "UTC" },
    { name: "sweep-someday", data: { kind: "someday-sweep" } }
  );
  // Daily at 03:30 UTC: old messenger update ids and expired link codes.
  await getReminderQueue().upsertJobScheduler(
    "channel-update-cleanup",
    { pattern: "30 3 * * *", tz: "UTC" },
    {
      name: "cleanup-channel-updates",
      data: { kind: "channel-update-cleanup" },
    }
  );
  await getNudgeQueue().upsertJobScheduler(
    "proactive-nudge-sweep",
    { every: 15 * 60_000 },
    { name: "sweep-nudges", data: { kind: "sweep" } }
  );
  await getHubRecurrenceQueue().upsertJobScheduler(
    "hub-recurrence-sweep",
    { every: RECURRENCE_SWEEP_INTERVAL_MS },
    { name: "sweep-hub-recurrences", data: { kind: "sweep" } }
  );
  await getLifetimeCheckoutReconciliationQueue().upsertJobScheduler(
    "lifetime-checkout-reconciliation",
    { every: 15 * 60_000 },
    { name: "sweep-lifetime-checkouts", data: { kind: "sweep" } }
  );
  await getTrialQueue().upsertJobScheduler(
    "trial-lifecycle-sweep",
    { every: 60 * 60_000 },
    { name: "sweep-trials", data: { kind: "sweep" } }
  );
  await getTrialQueue().upsertJobScheduler(
    "student-recheck-sweep",
    { every: 60 * 60_000 },
    { name: "sweep-student-rechecks", data: { kind: "student-recheck" } }
  );
  await getOAuthCleanupQueue().upsertJobScheduler(
    "oauth-cleanup-sweep",
    { every: 60 * 60_000 },
    { name: "sweep-oauth", data: { kind: "sweep" } }
  );
  await getAccountLifecycleQueue().upsertJobScheduler(
    "account-lifecycle-sweep",
    { every: 60 * 60_000 },
    { name: "sweep-account-lifecycle", data: { kind: "sweep" } }
  );
  // 04:00 UTC: night in Europe, evening in the Americas.
  await getAccountLifecycleQueue().upsertJobScheduler(
    "sandbox-nightly-reset",
    { pattern: "0 4 * * *", tz: "UTC" },
    { name: "reset-sandbox-accounts", data: { kind: "sandbox-reset" } }
  );
  // Daily at 02:30 UTC: expired logs, idempotency records, old scheduling runs.
  await getAccountLifecycleQueue().upsertJobScheduler(
    "daily-cleanup",
    { pattern: "30 2 * * *", tz: "UTC" },
    { name: "cleanup-expired-rows", data: { kind: "cleanup" } }
  );
  await getEmailLifecycleQueue().upsertJobScheduler(
    "email-lifecycle-sweep",
    { every: 15 * 60_000 },
    { name: "sweep-email", data: { kind: "sweep" } }
  );
  await getEmailLifecycleQueue().upsertJobScheduler(
    "pro-gift-expiry",
    { every: 60 * 60_000 },
    { name: "gifts", data: { kind: "gifts" } }
  );
  await getEmailLifecycleQueue().upsertJobScheduler(
    "email-broadcast-sender",
    { every: 60_000 },
    { name: "broadcasts", data: { kind: "broadcasts" } }
  );
  await getHubWebhookQueue().upsertJobScheduler(
    "hub-webhook-sweep",
    { every: 5 * 60_000 },
    { name: "sweep-hub-webhooks", data: { kind: "sweep" } }
  );
  await getImportQueue().upsertJobScheduler(
    "import-stuck-run-sweep",
    { every: 10 * 60_000 },
    { name: "sweep-imports", data: { kind: "sweep" } }
  );
  const mailAccountIds = await listActiveMailAccountIds();
  await Promise.all(
    mailAccountIds.map((accountId) => ensureMailSyncSchedule(accountId))
  );
  await startImapIdleWatchers(mailAccountIds);
  await logger.info(
    "Needt background worker started",
    {
      buildSha: BUILD_SHA,
      queues: workers.map((worker) => worker.name),
    },
    LOG_SOURCE
  );
}

let shuttingDown = false;
const healthInterval = setInterval(() => {
  void collectOperationsHealth({ alert: true }).catch((error) => {
    Sentry.captureException(error);
  });
}, 60_000);
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(healthInterval);
  if (workerTickInterval) clearInterval(workerTickInterval);
  workerTickInterval = null;
  if (releaseHeartbeatInterval) clearInterval(releaseHeartbeatInterval);
  releaseHeartbeatInterval = null;
  if (externalHeartbeatInterval) clearInterval(externalHeartbeatInterval);
  externalHeartbeatInterval = null;
  if (releaseHeartbeatRedis) {
    const redis = releaseHeartbeatRedis;
    releaseHeartbeatRedis = null;
    await Promise.race([
      removeWorkerReleaseHeartbeat(
        redis,
        BUILD_SHA,
        WORKER_RELEASE_HEARTBEAT_VALUE
      ).catch(() => undefined),
      new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 1_000);
        timeout.unref();
      }),
    ]);
  }
  await logger.info("Needt background worker stopping", { signal }, LOG_SOURCE);
  await stopWorkerHealthServer(workerHealthServer);
  workerHealthServer = null;
  await closeImapIdleWatchers();
  await Promise.all(workers.map((worker) => worker.close()));
  await closeQueues();
  await closeRedisConnection();
}

process.once("SIGTERM", () => {
  void shutdown("SIGTERM").finally(() => process.exit(0));
});
process.once("SIGINT", () => {
  void shutdown("SIGINT").finally(() => process.exit(0));
});

if (process.env.NODE_ENV !== "test") {
  void start().catch(async (error) => {
    await logger.error(
      "Needt background worker could not start",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    await shutdown("startup-error");
    process.exit(1);
  });
}
