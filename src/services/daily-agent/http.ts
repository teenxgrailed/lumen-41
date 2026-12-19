import type { WorkspaceKey } from "@/services/agent-hub/context";

import {
  type DailyAgentModel,
  dailyAgentPrompt,
  platformGuides,
  timeLabel,
} from "./prompt";
import type { DailyAgentSetupInput } from "./schemas";
import { parseRunTime } from "./schemas";
import { getDailyAgent, pauseDailyAgent, setupDailyAgent } from "./service";

/** The status with the prompt and the per-AI steps, for the card and REST. */
export async function dailyAgentWithGuide(
  key: WorkspaceKey,
  model: DailyAgentModel = "sonnet"
) {
  const status = await getDailyAgent(key);
  const time = status.runTime
    ? timeLabel(status.runTime.hour, status.runTime.minute)
    : "07:00";
  return {
    ...status,
    prompt: dailyAgentPrompt(),
    setup: platformGuides(time, model),
  };
}

export async function applyDailyAgentSetup(
  key: WorkspaceKey,
  input: DailyAgentSetupInput
) {
  if (input.action === "pause") return pauseDailyAgent(key);
  return setupDailyAgent(key, {
    ...parseRunTime(input.time),
    timezone: input.timezone,
  });
}
