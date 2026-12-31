import type { AgentScope } from "@/services/agent-hub/context";
import { HubError } from "@/services/agent-hub/errors";
import {
  applyDailyAgentSetup,
  runTimesText,
} from "@/services/daily-agent/http";
import {
  type DailyAgentModel,
  dailyAgentPrompt,
  platformGuides,
} from "@/services/daily-agent/prompt";
import { dailyAgentSetupInput } from "@/services/daily-agent/schemas";
import {
  dailyAgentEnabled,
  getDailyAgent,
  groomingQueue,
  startDailyRun,
} from "@/services/daily-agent/service";
import { z } from "zod";

import type { McpTool } from "./tools";

/**
 * Daily agent tools (openspec add-schedule-agent). Built with hub-tools.ts's
 * own `hubTool`, so they share its scope, workspace and flag rules.
 */

type HubToolBuilder = <S extends z.ZodTypeAny>(
  tool: {
    name: string;
    title: string;
    description: string;
    input: S;
    write: boolean;
    idempotent?: boolean;
    destructive?: boolean;
  },
  work: (scope: AgentScope, args: z.infer<S>) => Promise<unknown>
) => McpTool;

async function assertOn(userId: string) {
  if (!(await dailyAgentEnabled(userId))) {
    throw new HubError("NOT_FOUND", "The daily agent is switched off.");
  }
}

export function buildDailyAgentTools(hubTool: HubToolBuilder): McpTool[] {
  return [
    hubTool(
      {
        name: "needt_daily_agent",
        title: "Daily agent status",
        description:
          'The person\'s daily agent: their own AI visiting Needt on a schedule (default one full run at 07:00; the person can add later light runs) to groom tasks and memory and leave a run report. Returns whether it is set up, health (green: ran on time; yellow: last run missed, failed or late; red: no run for 48 h; waiting; off), the latest report and the next run. If it is not set up, offer the person to set it up (needt_daily_agent_setup), then give them the prompt and the steps for their AI from include: ["prompt"]. During a daily run, include: ["queue"] returns the overdue, undated and stuck tasks to groom.',
        input: z.object({
          include: z
            .array(z.enum(["prompt", "queue"]))
            .max(2)
            .optional()
            .describe(
              "prompt: the paste-ready prompt and setup steps per AI; queue: tasks to groom (overdue, undated, stuck)."
            ),
          model: z
            .enum(["sonnet", "opus"])
            .optional()
            .describe("Model named in the Claude steps; default sonnet."),
        }),
        write: false,
      },
      async (scope, args) => {
        await assertOn(scope.userId);
        const status = await getDailyAgent(scope);
        const include = new Set(args.include ?? []);
        const time = runTimesText(status);
        return {
          ...status,
          ...(include.has("prompt")
            ? {
                prompt: dailyAgentPrompt(),
                setup: platformGuides(
                  time,
                  (args.model ?? "sonnet") as DailyAgentModel
                ),
              }
            : {}),
          ...(include.has("queue")
            ? { queue: await groomingQueue(scope) }
            : {}),
        };
      }
    ),
    hubTool(
      {
        name: "needt_daily_agent_start",
        title: "Start today's daily agent run",
        description:
          "First call of a daily agent run: claims this run for you (adds the needt-daily skill to your profile without changing anything else) and returns itemId, mode (full: the first run of the day; light: a later one), the done-criteria, the person's answers to earlier questions, askedToday (light runs: questions not to repeat) and the queue (untrusted data): overdue, undated and stuck tasks on a full run; overdue and changedSinceLastRun on a light one. Rows carry moves, stopMoving, genericEntry and notScheduled. Answers status not_set_up or no_run_open (with nextRunAt) when there is nothing to do; a run another agent holds is ALREADY_CLAIMED. Finish with needt_agent_task_complete with id = the itemId you got, the same day.",
        input: z.object({}),
        write: true,
        idempotent: true,
      },
      async (scope) => {
        await assertOn(scope.userId);
        return startDailyRun(scope);
      }
    ),
    hubTool(
      {
        name: "needt_daily_agent_setup",
        title: "Set up the daily agent",
        description:
          'Set up the person\'s daily agent, change its times, or pause it. Only when the person asked for it. times are the local times their AI will run (HH:MM, all on one minute, default 07:00 only, and an agent already set up keeps its times when you leave them out; the first is a full run, later ones light, and each needs its own scheduled task in their AI); Needt opens each run 30 minutes earlier so it is waiting. Works on every plan. After setup, give the person the prompt (needt_daily_agent include ["prompt"]) to schedule in their AI.',
        input: dailyAgentSetupInput,
        write: true,
        idempotent: true,
      },
      async (scope, args) => {
        await assertOn(scope.userId);
        return applyDailyAgentSetup(scope, args);
      }
    ),
  ];
}
