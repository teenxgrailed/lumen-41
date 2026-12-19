import { NextRequest, NextResponse } from "next/server";

import { HubError } from "@/services/agent-hub/errors";
import {
  authenticateHubAgent,
  hubRoute,
  parseJsonBody,
} from "@/services/agent-hub/http";
import {
  applyDailyAgentSetup,
  dailyAgentWithGuide,
} from "@/services/daily-agent/http";
import { dailyAgentSetupInput } from "@/services/daily-agent/schemas";
import {
  dailyAgentEnabled,
  groomingQueue,
} from "@/services/daily-agent/service";

/** Daily agent over REST (bearer), the same data as needt_daily_agent. ?queue=true adds the grooming queue. */
export async function GET(request: NextRequest) {
  return hubRoute(async () => {
    const auth = await authenticateHubAgent(request, false);
    if ("response" in auth) return auth.response;
    if (!(await dailyAgentEnabled(auth.scope.userId))) {
      throw new HubError("NOT_FOUND", "The daily agent is switched off.");
    }
    const view = await dailyAgentWithGuide(auth.scope);
    const queue =
      request.nextUrl.searchParams.get("queue") === "true"
        ? { queue: await groomingQueue(auth.scope) }
        : {};
    return NextResponse.json({ ...view, ...queue });
  });
}

/** Same body as needt_daily_agent_setup. */
export async function POST(request: NextRequest) {
  return hubRoute(async () => {
    const auth = await authenticateHubAgent(request, true);
    if ("response" in auth) return auth.response;
    if (!(await dailyAgentEnabled(auth.scope.userId))) {
      throw new HubError("NOT_FOUND", "The daily agent is switched off.");
    }
    const body = await parseJsonBody(request, dailyAgentSetupInput);
    if ("response" in body) return body.response;
    return NextResponse.json(await applyDailyAgentSetup(auth.scope, body.data));
  });
}
