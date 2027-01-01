import { RECURRENCE_SWEEP_INTERVAL_MS } from "@/services/agent-hub/constants";

import {
  CALDAV_SYNC_INTERVAL_MS,
  STALE_FEED_SWEEP_INTERVAL_MS,
  STALE_TASK_MAPPING_SWEEP_INTERVAL_MS,
} from "@/lib/queue/intervals";
import type { QUEUE_NAMES } from "@/lib/queue/types";

/*
 * Every job the worker runs on a schedule. The worker registers exactly these,
 * and Admin → Operations checks their last good run against the same list, so
 * a job that was never registered or went quiet shows as late.
 */

export interface PeriodicJob {
  /** The BullMQ job scheduler id, and the `CronState` row of its runs. */
  id: string;
  queue: keyof typeof QUEUE_NAMES;
  repeat: { every: number } | { pattern: string; tz: "UTC" };
  name: string;
  data: Record<string, string>;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A fast job is not called late for missing a couple of minutes. */
const MIN_TOLERANCE_MS = 10 * MINUTE;

const every = (ms: number) => ({ every: ms });
/** Once a day; `intervalMs` reads a pattern as daily. */
const daily = (pattern: string) => ({ pattern, tz: "UTC" as const });

function job(
  id: string,
  queue: PeriodicJob["queue"],
  repeat: PeriodicJob["repeat"],
  name: string,
  data: PeriodicJob["data"] = {}
): PeriodicJob {
  return { id, queue, repeat, name, data };
}

export const PERIODIC_JOBS: readonly PeriodicJob[] = [
  job(
    "calendar-webhook-renewal",
    "webhookRenew",
    every(6 * HOUR),
    "renew-webhooks"
  ),
  job(
    "caldav-sync-sweep",
    "calendarSync",
    every(CALDAV_SYNC_INTERVAL_MS),
    "sweep-caldav",
    { kind: "sweep" }
  ),
  job(
    "stale-feed-sweep",
    "calendarSync",
    every(STALE_FEED_SWEEP_INTERVAL_MS),
    "sweep-stale-feeds",
    { kind: "stale-sweep" }
  ),
  job(
    "stale-task-mapping-sweep",
    "calendarSync",
    every(STALE_TASK_MAPPING_SWEEP_INTERVAL_MS),
    "sweep-stale-task-mappings",
    { kind: "task-stale-sweep" }
  ),
  job(
    "bug-report-retry",
    "bugReportSync",
    every(30 * MINUTE),
    "retry-unsynced-reports"
  ),
  job("task-reminder-sweep", "reminders", every(MINUTE), "sweep-reminders", {
    kind: "sweep",
  }),
  job(
    "notification-digest-sweep",
    "reminders",
    every(5 * MINUTE),
    "sweep-digests",
    { kind: "digest" }
  ),
  job(
    "notification-activity-push-sweep",
    "reminders",
    every(2 * MINUTE),
    "sweep-activity-pushes",
    { kind: "activity" }
  ),
  job(
    "habit-presence-sweep",
    "reminders",
    every(5 * MINUTE),
    "sweep-habit-presence",
    { kind: "habits" }
  ),
  // Every 5 minutes: each person's 20:00 is a different instant, and the
  // sweep itself decides who is inside the window. Flag off = one row read.
  job(
    "habit-evening-push-sweep",
    "reminders",
    every(5 * MINUTE),
    "sweep-habit-evening",
    { kind: "habit-evening" }
  ),
  // Habits get the days they miss of the next seven, and a day that is over
  // leaves the lists. One flag row read while `habit_slots` was never on.
  job(
    "habit-slots-sweep",
    "reminders",
    every(30 * MINUTE),
    "sweep-habit-slots",
    { kind: "habit-slots" }
  ),
  // The morning and evening touches are due in a 5-minute window of each
  // person's own clock; the sweep decides who is inside it.
  job(
    "day-plan-touch-sweep",
    "reminders",
    every(5 * MINUTE),
    "sweep-day-plan-touch",
    { kind: "day-plan-touch" }
  ),
  // Stuck tasks made smaller, overloaded days eased. The sweep reads one flag
  // row while `always_easy_start` is off.
  job("easy-start-sweep", "reminders", every(30 * MINUTE), "sweep-easy-start", {
    kind: "easy-start-sweep",
  }),
  // Open tasks that are really ideas move to Ideas, at most 5 per person per
  // run, each with Undo. One flag row read while `idea_cards` is off.
  job("idea-sweep", "reminders", every(15 * MINUTE), "sweep-ideas", {
    kind: "idea-sweep",
  }),
  // A small batch of existing tasks with no entry gets one.
  job(
    "easy-start-backfill",
    "reminders",
    every(3 * HOUR),
    "backfill-easy-start",
    { kind: "easy-start-backfill" }
  ),
  // 03:00 UTC. The sweep itself checks both flags.
  job("someday-sweep", "reminders", daily("0 3 * * *"), "sweep-someday", {
    kind: "someday-sweep",
  }),
  // 03:30 UTC: old messenger update ids and expired link codes.
  job(
    "channel-update-cleanup",
    "reminders",
    daily("30 3 * * *"),
    "cleanup-channel-updates",
    { kind: "channel-update-cleanup" }
  ),
  job("proactive-nudge-sweep", "nudges", every(15 * MINUTE), "sweep-nudges", {
    kind: "sweep",
  }),
  job(
    "hub-recurrence-sweep",
    "hubRecurrence",
    every(RECURRENCE_SWEEP_INTERVAL_MS),
    "sweep-hub-recurrences",
    { kind: "sweep" }
  ),
  job(
    "lifetime-checkout-reconciliation",
    "lifetimeCheckoutReconciliation",
    every(15 * MINUTE),
    "sweep-lifetime-checkouts",
    { kind: "sweep" }
  ),
  job("trial-lifecycle-sweep", "trials", every(HOUR), "sweep-trials", {
    kind: "sweep",
  }),
  job(
    "student-recheck-sweep",
    "trials",
    every(HOUR),
    "sweep-student-rechecks",
    { kind: "student-recheck" }
  ),
  job("oauth-cleanup-sweep", "oauthCleanup", every(HOUR), "sweep-oauth", {
    kind: "sweep",
  }),
  // Hourly: plan everybody again. A no-op until the flag is on.
  job(
    "auto-reschedule-sweep",
    "reminders",
    every(HOUR),
    "sweep-auto-reschedule",
    { kind: "auto-reschedule" }
  ),
  // 02:30 UTC: expired logs, idempotency records and old scheduling runs.
  job(
    "daily-cleanup",
    "accountLifecycle",
    daily("30 2 * * *"),
    "cleanup-expired-rows",
    { kind: "cleanup" }
  ),
  job(
    "account-lifecycle-sweep",
    "accountLifecycle",
    every(HOUR),
    "sweep-account-lifecycle",
    { kind: "sweep" }
  ),
  // 04:00 UTC: night in Europe, evening in the Americas.
  job(
    "sandbox-nightly-reset",
    "accountLifecycle",
    daily("0 4 * * *"),
    "reset-sandbox-accounts",
    { kind: "sandbox-reset" }
  ),
  job(
    "email-lifecycle-sweep",
    "emailLifecycle",
    every(15 * MINUTE),
    "sweep-email",
    { kind: "sweep" }
  ),
  job("pro-gift-expiry", "emailLifecycle", every(HOUR), "gifts", {
    kind: "gifts",
  }),
  job("email-broadcast-sender", "emailLifecycle", every(MINUTE), "broadcasts", {
    kind: "broadcasts",
  }),
  job(
    "hub-webhook-sweep",
    "hubWebhooks",
    every(5 * MINUTE),
    "sweep-hub-webhooks",
    { kind: "sweep" }
  ),
  job(
    "import-stuck-run-sweep",
    "imports",
    every(10 * MINUTE),
    "sweep-imports",
    { kind: "sweep" }
  ),
];

export const intervalMs = (periodic: PeriodicJob) =>
  "every" in periodic.repeat ? periodic.repeat.every : 24 * HOUR;

/** Late after two intervals without a good run (ten minutes at least). */
export const toleranceMs = (periodic: PeriodicJob) =>
  Math.max(2 * intervalMs(periodic), MIN_TOLERANCE_MS);
