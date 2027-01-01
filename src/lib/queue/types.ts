export const QUEUE_NAMES = {
  calendarSync: "calendar-sync",
  reschedule: "reschedule",
  webhookRenew: "webhook-renew",
  mailSync: "mail-sync",
  bugReportSync: "bug-report-sync",
  reminders: "reminders",
  nudges: "nudges",
  lifetimeCheckoutReconciliation: "lifetime-checkout-reconciliation",
  trials: "trials",
  accountLifecycle: "account-lifecycle",
  imports: "imports",
  oauthCleanup: "oauth-cleanup",
  focus: "focus",
  emailLifecycle: "email-lifecycle",
  hubWebhooks: "hub-webhooks",
  hubRecurrence: "hub-recurrence",
} as const;

/** Agent hub webhook deliveries: "deliver" one, "sweep" re-queues lost ones. */
export type HubWebhookJobData =
  | { kind: "deliver"; deliveryId: string }
  | { kind: "sweep" };

export type CalendarWebhookProvider = "GOOGLE" | "OUTLOOK";

export interface CalendarSyncJobData {
  /** One feed to sync. Absent on the periodic sweep, which fans out per feed. */
  feedId?: string;
  /** One task-list mapping to sync (Google Tasks, Outlook Tasks, CalDAV). */
  taskMappingId?: string;
  kind?: "sweep" | "stale-sweep" | "task-stale-sweep";
  /** An event delete waiting out its Undo. */
  remove?: { eventId: string; mode: "single" | "series"; heldAt: string };
}

export interface RescheduleJobData {
  userId: string;
  runId?: string;
  /** The hourly replan: with Undo, and only if something would move. */
  automatic?: boolean;
  /** A replan after edits: the tasks the person changed themselves. */
  edited?: string[];
}

export interface WebhookRenewJobData {
  provider?: CalendarWebhookProvider;
  feedId?: string;
}

export interface MailSyncJobData {
  accountId: string;
}

export interface BugReportSyncJobData {
  reportId?: string;
}

export type ReminderJobData =
  | { kind: "sweep" }
  | { kind: "deliver"; reminderId: string }
  /** Daily digests and pushes for mentions, shares and system rows. */
  | { kind: "digest" }
  | { kind: "activity" }
  /** Habit pushes: reminders, evening check-in, QUIT milestones, re-engage. */
  | { kind: "habits" }
  /** The 20:00 "habits left today" push (flag `habit_evening_push`). */
  | { kind: "habit-evening" }
  /** Hourly: plan everybody again (flag `auto_reschedule`). */
  | { kind: "auto-reschedule" }
  /** The next seven days of every habit (flag `habit_slots`). */
  | { kind: "habit-slots" }
  /** The nightly Someday sweep (flags `day_plan` and `someday_sweep`). */
  | { kind: "someday-sweep" }
  | { kind: "channel-update-cleanup" }
  /** The two day plan touches (flag `day_plan_touches`), every 5 minutes. */
  | { kind: "day-plan-touch" }
  /** Always easy start: an easy first step for a task just created. */
  | { kind: "easy-start-create"; taskId: string }
  /** Always easy start: stuck tasks made smaller, overloaded days eased. */
  | { kind: "easy-start-sweep" }
  | { kind: "easy-start-backfill" }
  /** Idea cards: open tasks that are really ideas move to Ideas (with Undo). */
  | { kind: "idea-sweep" };

/** A delayed job per running Focus session, due at its planned end. */
export interface FocusJobData {
  kind: "ended";
  sessionId: string;
}

export interface NudgeJobData {
  kind: "sweep";
}

export interface HubRecurrenceJobData {
  kind: "sweep";
}

export interface LifetimeCheckoutReconciliationJobData {
  kind: "sweep";
}

export interface TrialJobData {
  /** "student-recheck": the yearly student-price check (docs/students.md). */
  kind: "sweep" | "student-recheck";
}

/**
 * The email programme (src/services/email-lifecycle). "sweep" decides and
 * sends lifecycle mail, "gifts" expires Pro gifts and sends gift notices,
 * "broadcasts" sends due broadcasts in batches.
 */
export interface EmailLifecycleJobData {
  kind: "sweep" | "gifts" | "broadcasts";
}

export interface OAuthCleanupJobData {
  kind: "sweep";
}

export type AccountLifecycleJobData =
  | { kind: "export"; requestId: string }
  | { kind: "delete"; requestId: string }
  /** A cancel an account deletion could not finish: only the id is left. */
  | { kind: "cancel-billing"; creemSubscriptionId: string }
  | { kind: "sweep" }
  /** Nightly: wipe and reseed sandbox accounts (docs/sandbox-accounts.md). */
  | { kind: "sandbox-reset" }
  /** Daily: expired logs, idempotency records and old scheduling runs. */
  | { kind: "cleanup" };

/**
 * A run carries only its id: the source token is read from the run row,
 * never queued. The sweep fails runs a lost worker left behind.
 */
export type ImportJobData = { importRunId: string } | { kind: "sweep" };
