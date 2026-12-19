import { z } from "zod";

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** The body of a setup or pause call, shared by MCP and REST. */
export const dailyAgentSetupInput = z.object({
  action: z.enum(["setup", "pause"]).default("setup"),
  time: z
    .string()
    .regex(TIME, "HH:MM, 24-hour")
    .optional()
    .describe("Local run time, HH:MM; default 07:00."),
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
