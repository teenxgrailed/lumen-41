import { NextRequest, NextResponse } from "next/server";

import { HubError } from "@/services/agent-hub/errors";
import {
  authenticateHubOwner,
  hubRoute,
  parseJsonBody,
} from "@/services/agent-hub/http";
import {
  applyDailyAgentSetup,
  dailyAgentWithGuide,
} from "@/services/daily-agent/http";
import { dailyAgentSetupInput } from "@/services/daily-agent/schemas";
import { dailyAgentEnabled } from "@/services/daily-agent/service";

/** The owner's daily agent for the Connections card (openspec add-schedule-agent). */
export async function GET(request: NextRequest) {
  return hubRoute(async () => {
    const auth = await authenticateHubOwner(request, false);
    if ("response" in auth) return auth.response;
    if (!(await dailyAgentEnabled(auth.scope.userId))) {
      throw new HubError("NOT_FOUND", "The daily agent is switched off.");
    }
    const model =
      request.nextUrl.searchParams.get("model") === "opus" ? "opus" : "sonnet";
    return NextResponse.json(await dailyAgentWithGuide(auth.scope, model));
  });
}

/** Set up, move or pause: { action: "setup" | "pause", time?: "HH:MM", timezone? }. */
export async function POST(request: NextRequest) {
  return hubRoute(async () => {
    const auth = await authenticateHubOwner(request, true);
    if ("response" in auth) return auth.response;
    if (!(await dailyAgentEnabled(auth.scope.userId))) {
      throw new HubError("NOT_FOUND", "The daily agent is switched off.");
    }
    const body = await parseJsonBody(request, dailyAgentSetupInput);
    if ("response" in body) return body.response;
    await applyDailyAgentSetup(auth.scope, body.data);
    return NextResponse.json(await dailyAgentWithGuide(auth.scope));
  });
}
