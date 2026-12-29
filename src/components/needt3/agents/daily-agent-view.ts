import {
  DAILY_AGENT_DEFAULT_TIMES,
  DAILY_AGENT_MAX_RUNS,
  timeLabel,
  timesLabel,
} from "@/services/daily-agent/prompt";

import { calendarDayDifference, newDate } from "@/lib/date-utils";

import type {
  DailyAgentChange,
  DailyAgentRun,
  DailyAgentState,
} from "../connections/useDailyAgent";

/*
 * What the Daily agent panel says, as pure functions of the API view: labels,
 * times, which buttons show in which state. Nothing here reads the clock on
 * its own; `now` comes in so the tests can pin it.
 */

export type PanelHealth = DailyAgentState["health"]["status"];

type StatusView = Pick<DailyAgentState, "setUp" | "active" | "health"> & {
  /** Newest first; says whether "late" is really a failed or missed run. */
  runs?: readonly Pick<DailyAgentRun, "status">[];
};

/** The newest run that is over: "failed", "missed", "done" or none yet. */
function lastClosed(s: StatusView) {
  return s.runs?.find((r) => r.status !== "open")?.status;
}

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const p2 = (n: number) => String(n).padStart(2, "0");

/** "19:03" in the viewer's own clock. */
export function clock(date: Date) {
  return `${p2(date.getHours())}:${p2(date.getMinutes())}`;
}

/** "Fri 18 Dec". */
export function dayLabel(date: Date) {
  return `${DOW[date.getDay()]} ${date.getDate()} ${MON[date.getMonth()]}`;
}

/** "Today, 19:03" or "Fri 18 Dec, 19:01". */
export function whenLabel(iso: string, now: Date = newDate()) {
  const date = newDate(iso);
  if (isNaN(date.getTime())) return "";
  return calendarDayDifference(date, now) === 0
    ? `Today, ${clock(date)}`
    : `${dayLabel(date)}, ${clock(date)}`;
}

/** The next run: "Today, 19:00", "Tomorrow, 07:00" or "Mon 21 Dec, 07:00". */
export function nextRunLabel(iso: string, now: Date = newDate()) {
  const date = newDate(iso);
  if (isNaN(date.getTime())) return "";
  const days = calendarDayDifference(date, now);
  if (days === 0) return `Today, ${clock(date)}`;
  if (days === 1) return `Tomorrow, ${clock(date)}`;
  return `${dayLabel(date)}, ${clock(date)}`;
}

/** "seen today, 19:03" or "seen Fri 18 Dec". */
export function seenLabel(iso: string, now: Date = newDate()) {
  const date = newDate(iso);
  if (isNaN(date.getTime())) return "";
  return calendarDayDifference(date, now) === 0
    ? `seen today, ${clock(date)}`
    : `seen ${dayLabel(date)}`;
}

/** A date-only value or an ISO one as "Tue 22 Dec"; null is "No date". */
export function changeDate(value: string | null | undefined) {
  if (value === null) return "No date";
  if (!value) return "";
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  if (isNaN(date.getTime())) return "";
  return `${DOW[date.getUTCDay()]} ${date.getUTCDate()} ${MON[date.getUTCMonth()]}`;
}

export const CHANGE_TAG: Record<string, string> = {
  moved: "Moved",
  dated: "Dated",
  done: "Done",
  subtask: "First step",
  created: "Created",
  updated: "Updated",
};

/** The right-hand cell of a change row: a move, a date, or nothing. */
export function changeCell(change: DailyAgentChange) {
  const to = changeDate(change.to);
  if (change.from !== undefined && to) {
    return { kind: "move" as const, from: changeDate(change.from), to };
  }
  if (to) return { kind: "on" as const, to: `on ${to}` };
  return null;
}

const DEFAULT_TIMES = DAILY_AGENT_DEFAULT_TIMES.map((t) => ({
  hour: Number(t.slice(0, 2)),
  minute: Number(t.slice(3)),
}));

/** The run times as the sentence says them: "07:00, 13:00 and 19:00". */
export function timesSentence(
  times: readonly { hour: number; minute: number }[] | undefined
) {
  return timesLabel(times?.length ? times : DEFAULT_TIMES);
}

/** "07:00 · 13:00 · 19:00" for the Visits row. */
export function timesRow(
  times: readonly { hour: number; minute: number }[] | undefined
) {
  return (times ?? []).map((t) => timeLabel(t.hour, t.minute)).join(" · ");
}

/** The times as the editor holds them, "HH:MM" each. */
export function timesInputs(
  times: readonly { hour: number; minute: number }[] | undefined
) {
  return (times?.length ? times : DEFAULT_TIMES).map((t) =>
    timeLabel(t.hour, t.minute)
  );
}

/**
 * What the editor may save: 1 to 4 times, each HH:MM, all on the same minute
 * (the API's rule). Returns the reason it cannot, or null.
 */
export function timesProblem(times: readonly string[]) {
  if (!times.length) return "Add a time.";
  if (times.length > DAILY_AGENT_MAX_RUNS)
    return `At most ${DAILY_AGENT_MAX_RUNS} times a day.`;
  const re = /^([01]\d|2[0-3]):([0-5]\d)$/;
  if (times.some((t) => !re.test(t))) return "Use HH:MM for every time.";
  if (new Set(times.map((t) => t.slice(3))).size > 1)
    return "All times must be on the same minute.";
  if (new Set(times).size !== times.length) return "Each time once.";
  return null;
}

/** The lines of the summary: the agent writes one sentence per line. */
export function summaryLines(summary: string | null | undefined) {
  return (summary ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

const COUNTS: [string, string][] = [
  ["tasksReviewed", "reviewed"],
  ["tasksUpdated", "updated"],
  ["tasksCreated", "created"],
  ["memoriesWritten", "saved to memory"],
];

/** The counts the report carries, in order; a number it did not send is left out. */
export function reportCounts(data: Record<string, unknown> | undefined) {
  return COUNTS.flatMap(([key, label]) => {
    const n = data?.[key];
    return typeof n === "number" && Number.isFinite(n) ? [{ n, label }] : [];
  });
}

/** The headline of the status card. */
export function healthLabel(s: StatusView) {
  if (!s.setUp) return "Not set up";
  if (!s.active) return "Paused";
  const last = lastClosed(s);
  const labels: Record<PanelHealth, string> = {
    green: "Ran on time",
    yellow:
      last === "failed"
        ? "Last run failed"
        : last === "missed"
          ? "Missed a run"
          : "Late",
    red: "Not running",
    waiting: last === "failed" ? "First run failed" : "Waiting for first run",
    off: "Off",
  };
  return labels[s.health.status];
}

/**
 * The one thing to do when a run is late, failed or missing, matching the ink
 * button. Null in every other state: waiting says it in the reason itself.
 */
export function nextStep(
  s: Pick<DailyAgentState, "setUp" | "active" | "health" | "promptOutdated">,
  agentName: string | null | undefined
) {
  if (!s.setUp || !s.active) return null;
  const h = s.health.status;
  if (h !== "yellow" && h !== "red") return null;
  const ai = agentName || "your AI";
  return s.promptOutdated
    ? `Next: copy the new prompt into ${ai}, then press Run now.`
    : `Next: press Run now, then run the scheduled task in ${ai}.`;
}

/** The colour key of the status mark: a paused agent is idle whatever its last health. */
export function healthTone(s: StatusView): "green" | "yellow" | "red" | "idle" {
  if (!s.setUp || !s.active) return "idle";
  const h = s.health.status;
  return h === "green" || h === "yellow" || h === "red" ? h : "idle";
}

export type ButtonKey = "run" | "copy" | "resume" | "pause";

/**
 * Which buttons the status card shows, and which one is the ink one. Paused:
 * Resume leads and there is no Run now (the API refuses it). Running: Run now
 * and Copy prompt, and Pause as a quiet text button. The primary is the next
 * thing the person most likely needs: copy the prompt while it is outdated or
 * the first run is pending, Run now when a run is late or missing.
 */
export function cardButtons(
  s: Pick<DailyAgentState, "setUp" | "active" | "health" | "promptOutdated">
): { show: ButtonKey[]; primary: ButtonKey | null } {
  if (!s.setUp) return { show: ["copy"], primary: null };
  if (!s.active) return { show: ["resume", "copy"], primary: "resume" };
  const h = s.health.status;
  const primary: ButtonKey | null =
    s.promptOutdated || h === "waiting"
      ? "copy"
      : h === "red" || h === "yellow"
        ? "run"
        : null;
  return { show: ["run", "copy", "pause"], primary };
}

const RUN_STATUS: Record<
  string,
  [string, "green" | "yellow" | "red" | "idle"]
> = {
  done: ["Done", "green"],
  failed: ["Failed", "red"],
  missed: ["Missed", "yellow"],
  open: ["Waiting", "idle"],
};

/** A run's status word and tone; a status we do not know is shown as it is. */
export function runStatus(status: string) {
  const known = RUN_STATUS[status];
  if (known) return { label: known[0], tone: known[1] };
  return {
    label: status ? status[0].toUpperCase() + status.slice(1) : "Unknown",
    tone: "idle" as const,
  };
}

/**
 * The line under a run: what the report said for a finished one; for the rest
 * a plain reason from its status (the API gives a result only for a done run).
 */
export function runLine(run: Pick<DailyAgentRun, "status" | "result">) {
  if (run.result) return run.result;
  if (run.status === "open") return "Waiting for your AI to pick it up";
  if (run.status === "missed") return "No report left in time";
  if (run.status === "failed") return "The run did not finish";
  return "";
}

/** What "You answered" says for a stored answer. */
export function answerLabel(answer: string) {
  if (answer === "done") return "Done";
  if (answer === "not_yet") return "Not yet";
  return answer;
}
