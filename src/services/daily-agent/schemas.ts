import { z } from "zod";

import { DAILY_AGENT_MAX_RUNS } from "./prompt";

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** The body of a setup, pause or answer call, shared by MCP and REST. */
export const dailyAgentSetupInput = z.object({
  action: z.enum(["setup", "pause", "resume", "run_now"]).default("setup"),
  time: z
    .string()
    .regex(TIME, "HH:MM, 24-hour")
    .optional()
    .describe("One local run time, HH:MM. Older form of times."),
  times: z
    .array(z.string().regex(TIME, "HH:MM, 24-hour"))
    .min(1)
    .max(DAILY_AGENT_MAX_RUNS)
    .optional()
    .describe(
      'Local run times, HH:MM, all on the same minute; default ["07:00"], and an agent already set up keeps its times when this is left out. More times, such as "13:00" and "19:00", add light runs after the first full one; their AI needs a scheduled task for each.'
    ),
  timezone: z
    .string()
    .max(64)
    .optional()
    .describe("IANA zone; defaults to the person's Needt time zone."),
});
export type DailyAgentSetupInput = z.infer<typeof dailyAgentSetupInput>;

/** "07:30" to { hour: 7, minute: 30 }; missing means 07:00. */
export function parseRunTime(time: string | undefined) {
  const match = TIME.exec(time ?? "07:00");
  return { hour: Number(match?.[1] ?? 7), minute: Number(match?.[2] ?? 0) };
}

/** The run times a setup asks for: times, else the one time, else none named. */
export function parseRunTimes(input: { time?: string; times?: string[] }) {
  const raw = input.times?.length
    ? input.times
    : input.time
      ? [input.time]
      : null;
  return raw?.map((t) => parseRunTime(t));
}

/** An answer from the status screen to a question or a "To confirm" task of a report. */
export const dailyAgentAnswerInput = z.object({
  action: z.literal("answer"),
  itemId: z.string().min(1).max(64),
  /** The question text as the report put it, or a task id from toConfirm. */
  question: z.string().min(1).max(500).optional(),
  taskId: z.string().min(1).max(64).optional(),
  /** For a task: "done" completes it now; "not_yet" or any other words go to the next run. */
  answer: z.string().min(1).max(1000),
});
export type DailyAgentAnswerInput = z.infer<typeof dailyAgentAnswerInput>;

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const focusProject = z.object({
  projectId: z.string(),
  projectName: z.string(),
});
const focusDay = z.object({
  date: z.string().regex(DATE_KEY),
  projects: z.array(focusProject),
  tasksPlaced: z.number().int().min(0),
});
const focusProposal = z.object({
  date: z.string().regex(DATE_KEY),
  projectId: z.string(),
  note: z.string().optional(),
});

/**
 * The day focus part of a run report's `data` (openspec add-day-focus-project):
 * today's focus with the tasks placed on it, the week's, and the proposals the
 * run made. Each part is read on its own, so a malformed one is dropped
 * instead of failing the report; an older prompt sends none of them.
 */
export function parseFocusReport(data: unknown): {
  focus: z.infer<typeof focusDay> | null;
  weekFocus: z.infer<typeof focusDay>[];
  focusProposals: z.infer<typeof focusProposal>[];
} {
  const source = (data ?? {}) as Record<string, unknown>;
  const focus = focusDay.safeParse(source.focus);
  const week = z.array(focusDay).safeParse(source.weekFocus);
  const proposals = z.array(focusProposal).safeParse(source.focusProposals);
  return {
    focus: focus.success ? focus.data : null,
    weekFocus: week.success ? week.data : [],
    focusProposals: proposals.success ? proposals.data : [],
  };
}
