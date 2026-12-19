import { NextRequest, NextResponse } from "next/server";

import { HubError } from "@/services/agent-hub/errors";
import { authenticateHubAgent, hubRoute } from "@/services/agent-hub/http";
import {
  dailyAgentEnabled,
  startDailyRun,
} from "@/services/daily-agent/service";

/** Starts today's daily agent run for the calling agent, as needt_daily_agent_start. */
export async function POST(request: NextRequest) {
  return hubRoute(async () => {
    const auth = await authenticateHubAgent(request, true);
    if ("response" in auth) return auth.response;
    if (!(await dailyAgentEnabled(auth.scope.userId))) {
      throw new HubError("NOT_FOUND", "The daily agent is switched off.");
    }
    return NextResponse.json(await startDailyRun(auth.scope));
  });
}
