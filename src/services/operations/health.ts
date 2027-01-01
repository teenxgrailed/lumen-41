import { raiseOperationsAlert } from "@/services/operations/alerts";
import {
  overdueJobs,
  periodicStates,
} from "@/services/operations/periodic-runs";
import { Queue } from "bullmq";

import {
  getBugReportSyncQueue,
  getCalendarSyncQueue,
  getMailSyncQueue,
  getNudgeQueue,
  getReminderQueue,
  getRescheduleQueue,
  getWebhookRenewQueue,
} from "@/lib/queue/queues";

export function operationsQueues(): Queue[] {
  return [
    getRescheduleQueue(),
    getCalendarSyncQueue(),
    getWebhookRenewQueue(),
    getMailSyncQueue(),
    getBugReportSyncQueue(),
    getReminderQueue(),
    getNudgeQueue(),
  ];
}

export async function collectOperationsHealth(options?: { alert?: boolean }) {
  const queueMetrics = await Promise.all(
    operationsQueues().map(async (queue) => {
      const [counts, oldest] = await Promise.all([
        queue.getJobCounts("waiting", "active", "failed"),
        queue.getWaiting(0, 0),
      ]);
      const oldestTimestamp = oldest[0]?.timestamp ?? null;
      const oldestWaitingAgeMs = oldestTimestamp
        ? Math.max(0, Date.now() - oldestTimestamp)
        : 0;
      const severity =
        counts.waiting > 500 || oldestWaitingAgeMs > 10 * 60_000
          ? "critical"
          : counts.waiting > 100 || oldestWaitingAgeMs > 2 * 60_000
            ? "warning"
            : "healthy";
      if (options?.alert && severity !== "healthy") {
        await raiseOperationsAlert(
          `queue:${queue.name}`,
          severity,
          `${queue.name} queue is ${severity}: ${counts.waiting} waiting, oldest ${Math.round(oldestWaitingAgeMs / 1000)}s`
        );
      }
      return {
        name: queue.name,
        ...counts,
        severity,
        oldestWaitingAt: oldestTimestamp
          ? new Date(oldestTimestamp).toISOString()
          : null,
        oldestWaitingAgeMs,
      };
    })
  );

  const cronStates = await periodicStates();
  if (options?.alert) {
    await Promise.all(
      cronStates
        .filter((cron) => cron.overdue)
        .map((cron) =>
          // A warning (Sentry and the log; a critical one is also mailed), once
          // a day for as long as the job stays late.
          raiseOperationsAlert(
            `cron:${cron.id}`,
            "warning",
            `${cron.id} cron missed its execution window`,
            { repeatAfterSeconds: 24 * 60 * 60 }
          )
        )
    );
  }
  return {
    queues: queueMetrics,
    cronStates,
    overdue: overdueJobs(cronStates),
  };
}
