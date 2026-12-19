/**
 * Daily agent health (openspec add-schedule-agent, design decision 4). Pure:
 * decided only from Needt's own occurrences, never from the AI platform's
 * "succeeded" (a platform run can end cleanly without calling Needt).
 */

export type DailyAgentHealth = "off" | "waiting" | "green" | "yellow" | "red";

/** A daily run finished within this long of now counts as on time. */
export const ON_TIME_MS = 26 * 60 * 60 * 1000;
/** No finished run for this long is red. */
export const RED_AFTER_MS = 48 * 60 * 60 * 1000;

export interface OccurrenceRow {
  id: string;
  status: string;
  createdAt: Date;
  closedAt: Date | null;
}

/** An occurrence opened this close to setup is the "Run now" one: missing it is not a missed day. */
const SETUP_GRACE_MS = 2 * 60 * 1000;

export interface HealthInput {
  /** null: no daily agent set up. */
  recurrence: {
    active: boolean;
    createdAt: Date;
    /** Setup, resume or time change; health is judged from here. */
    healthSince?: Date | null;
    /** Why the latest due run did not open, when it is newer than the last run. */
    lastSkipReason?: string | null;
    lastSkipAt?: Date | null;
  } | null;
  /** Newest first. */
  occurrences: readonly OccurrenceRow[];
  /** The newest finished run, when it is older than the occurrences passed. */
  lastDone?: OccurrenceRow | null;
  enabled: boolean;
  now: Date;
}

export interface HealthResult {
  status: DailyAgentHealth;
  lastRunAt: Date | null;
  /** The occurrence the status is about (latest closed one for yellow/red). */
  occurrenceId: string | null;
  reason: string;
}

const TERMINAL = ["done", "failed", "cancelled"];

export function computeHealth(input: HealthInput): HealthResult {
  const { recurrence, occurrences, enabled, now } = input;
  if (!enabled || !recurrence) {
    return {
      status: "off",
      lastRunAt: null,
      occurrenceId: null,
      reason: enabled ? "Not set up." : "Turned off.",
    };
  }
  const lastDone =
    occurrences.find((o) => o.status === "done") ?? input.lastDone ?? null;
  const lastRunAt = lastDone ? (lastDone.closedAt ?? lastDone.createdAt) : null;
  if (!recurrence.active) {
    return { status: "off", lastRunAt, occurrenceId: null, reason: "Paused." };
  }
  const since = recurrence.healthSince ?? recurrence.createdAt;
  const counted = occurrences.filter(
    (o) =>
      o.status === "done" ||
      o.createdAt.getTime() > since.getTime() + SETUP_GRACE_MS
  );
  const latestClosed = counted.find((o) => TERMINAL.includes(o.status)) ?? null;
  const baseline =
    lastRunAt && lastRunAt.getTime() > since.getTime() ? lastRunAt : since;
  const sinceRun = now.getTime() - baseline.getTime();
  const skipped =
    recurrence.lastSkipReason &&
    recurrence.lastSkipAt &&
    recurrence.lastSkipAt.getTime() > baseline.getTime()
      ? ` The last run did not open: ${recurrence.lastSkipReason}.`
      : "";

  if (sinceRun > RED_AFTER_MS) {
    return {
      status: "red",
      lastRunAt,
      // Keyed on the baseline, so one dead streak alerts once.
      occurrenceId: `since-${baseline.toISOString()}`,
      reason:
        (lastRunAt
          ? "No finished run for over 48 hours."
          : "No run yet, 48 hours after setup.") + skipped,
    };
  }
  if (latestClosed && latestClosed.status !== "done") {
    return {
      status: "yellow",
      lastRunAt,
      occurrenceId: latestClosed.id,
      reason:
        latestClosed.status === "failed"
          ? "The last run failed."
          : "The last run was missed: it was not finished in time.",
    };
  }
  if (lastRunAt && sinceRun > ON_TIME_MS) {
    return {
      status: "yellow",
      lastRunAt,
      occurrenceId: occurrences[0]?.id ?? null,
      reason: "The run is late." + skipped,
    };
  }
  if (!lastRunAt) {
    return {
      status: "waiting",
      lastRunAt: null,
      occurrenceId: null,
      reason: "Waiting for the first run.",
    };
  }
  return {
    status: "green",
    lastRunAt,
    occurrenceId: lastDone?.id ?? null,
    reason: "Ran on time.",
  };
}
