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
import {
  dailyAgentAnswerInput,
  dailyAgentSetupInput,
} from "@/services/daily-agent/schemas";
import {
  answerDailyAgent,
  dailyAgentEnabled,
} from "@/services/daily-agent/service";
import { runOp } from "@/services/ops";
import { z } from "zod";

import { resolveWorkspaceAccess } from "@/lib/auth/workspace-auth";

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

const postBody = z.union([dailyAgentAnswerInput, dailyAgentSetupInput]);

/**
 * Set up or move: { action: "setup", times?: ["HH:MM"], timezone? }; switch
 * off and on: { action: "pause" | "resume" }; open a run at once in place of
 * the next one: { action: "run_now" }; or answer a report: { action: "answer",
 * itemId, question | taskId, answer } ("done" on a task completes it).
 */
export async function POST(request: NextRequest) {
  return hubRoute(async () => {
    const auth = await authenticateHubOwner(request, true);
    if ("response" in auth) return auth.response;
    if (!(await dailyAgentEnabled(auth.scope.userId))) {
      throw new HubError("NOT_FOUND", "The daily agent is switched off.");
    }
    const body = await parseJsonBody(request, postBody);
    if ("response" in body) return body.response;
    if (body.data.action === "answer") {
      const { userId, workspaceId } = auth.scope;
      await answerDailyAgent(auth.scope, body.data, undefined, async (taskId) =>
        runOp(
          "task.complete",
          { taskId },
          {
            userId,
            workspace: await resolveWorkspaceAccess({
              userId,
              requestedWorkspaceId: workspaceId,
            }),
            actor: "user",
          }
        )
      );
    } else {
      await applyDailyAgentSetup(auth.scope, body.data);
    }
    return NextResponse.json(await dailyAgentWithGuide(auth.scope));
  });
}
