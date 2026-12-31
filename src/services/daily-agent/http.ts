import type { WorkspaceKey } from "@/services/agent-hub/context";

import {
  DAILY_AGENT_DEFAULT_TIMES,
  type DailyAgentModel,
  dailyAgentPrompt,
  platformGuides,
  timesLabel,
} from "./prompt";
import type { DailyAgentSetupInput } from "./schemas";
import { parseRunTime, parseRunTimes } from "./schemas";
import {
  getDailyAgent,
  pauseDailyAgent,
  resumeDailyAgent,
  runDailyAgentNow,
  setupDailyAgent,
} from "./service";

/** "07:00" or "07:00, 13:00 and 19:00" for the status, or the default before setup. */
export function runTimesText(status: {
  runTimes?: { hour: number; minute: number }[];
}) {
  return status.runTimes?.length
    ? timesLabel(status.runTimes)
    : timesLabel(DAILY_AGENT_DEFAULT_TIMES.map((t) => parseRunTime(t)));
}

/** The status with the prompt and the per-AI steps, for the card and REST. */
export async function dailyAgentWithGuide(
  key: WorkspaceKey,
  model: DailyAgentModel = "sonnet"
) {
  const status = await getDailyAgent(key);
  return {
    ...status,
    prompt: dailyAgentPrompt(),
    setup: platformGuides(runTimesText(status), model),
  };
}

export async function applyDailyAgentSetup(
  key: WorkspaceKey,
  input: DailyAgentSetupInput
) {
  if (input.action === "pause") return pauseDailyAgent(key);
  if (input.action === "resume") return resumeDailyAgent(key);
  if (input.action === "run_now") return runDailyAgentNow(key);
  return setupDailyAgent(key, {
    times: parseRunTimes(input),
    timezone: input.timezone,
  });
}
