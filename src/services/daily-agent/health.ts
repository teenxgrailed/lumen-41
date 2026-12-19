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
  /** Set by the hub when it closed the occurrence as missed. */
  missed?: boolean;
}

export interface HealthInput {
  /** null: no daily agent set up. */
  recurrence: { active: boolean; createdAt: Date } | null;
  /** Newest first. */
  occurrences: readonly OccurrenceRow[];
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
  const lastDone = occurrences.find((o) => o.status === "done") ?? null;
  const lastRunAt = lastDone ? (lastDone.closedAt ?? lastDone.createdAt) : null;
  if (!recurrence.active) {
    return { status: "off", lastRunAt, occurrenceId: null, reason: "Paused." };
  }
  const latestClosed =
    occurrences.find((o) => TERMINAL.includes(o.status)) ?? null;
  const sinceRun =
    now.getTime() - (lastRunAt ?? recurrence.createdAt).getTime();

  if (sinceRun > RED_AFTER_MS) {
    return {
      status: "red",
      lastRunAt,
      // Keyed on the newest occurrence, so a red day alerts once per day at most.
      occurrenceId: occurrences[0]?.id ?? null,
      reason: lastRunAt
        ? "No finished run for over 48 hours."
        : "No run yet, 48 hours after setup.",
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
      reason: "The run is late.",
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
