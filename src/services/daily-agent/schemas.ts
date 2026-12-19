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
