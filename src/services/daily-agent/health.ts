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

/** Before the first run ever, after this long the card says how to start. */
export const FIRST_RUN_HINT_MS = 24 * 60 * 60 * 1000;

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
  /** How long after a run the next one is still on time; default ON_TIME_MS (one run a day). */
  onTimeMs?: number;
}

export interface HealthResult {
  status: DailyAgentHealth;
  lastRunAt: Date | null;
  /** The occurrence the status is about (latest closed one for yellow/red). */
  occurrenceId: string | null;
  reason: string;
}

const TERMINAL = ["done", "failed", "cancelled"];

/**
 * Why a due run did not open, in words a person reads. The keys are the hub's
 * `SkipReason` codes (agent-hub/recurrences.ts); a code without a sentence
 * here is left out, never printed.
 */
const SKIP_WORDS: Record<string, string> = {
  previous_open: "The next one did not open while the last was still waiting.",
  plan: "Your plan did not allow the next run.",
  plan_limit: "You reached your plan's limit, so the next run did not open.",
  hub_disabled: "Agents are turned off for your account.",
  daily_agent_off: "The daily agent was turned off.",
  assignee_unavailable: "The agent it was given to is not available.",
  creator_unavailable: "The agent that set it up is not available.",
  invalid_rule: "Needt could not read your visit times. Save them again.",
};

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
    return {
      status: "off",
      lastRunAt,
      occurrenceId: null,
      reason: "No runs until you resume.",
    };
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
  const skipWords =
    recurrence.lastSkipReason &&
    recurrence.lastSkipAt &&
    recurrence.lastSkipAt.getTime() > baseline.getTime()
      ? SKIP_WORDS[recurrence.lastSkipReason]
      : undefined;
  const skipped = skipWords ? ` ${skipWords}` : "";

  if (!lastRunAt) {
    // Never ran yet: the person may not have scheduled the prompt in their AI.
    // No yellow, no red, no alert until the first finished run; a hint after a day.
    const failed = latestClosed?.status === "failed";
    return {
      status: "waiting",
      lastRunAt: null,
      occurrenceId: null,
      reason: failed
        ? "The first run failed. Run the task once more in your AI to test it."
        : (sinceRun > FIRST_RUN_HINT_MS ? "No run yet. " : "") +
          "Add the prompt to your AI as a scheduled task, then run it once.",
    };
  }
  if (sinceRun > RED_AFTER_MS) {
    return {
      status: "red",
      lastRunAt,
      // Keyed on the baseline, so one dead streak alerts once.
      occurrenceId: `since-${baseline.toISOString()}`,
      reason: "No finished run for over 48 hours." + skipped,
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
  if (sinceRun > (input.onTimeMs ?? ON_TIME_MS)) {
    return {
      status: "yellow",
      lastRunAt,
      occurrenceId: occurrences[0]?.id ?? null,
      reason: "The run is late." + skipped,
    };
  }
  return {
    status: "green",
    lastRunAt,
    occurrenceId: lastDone?.id ?? null,
    reason: "The last run finished on schedule.",
  };
}
