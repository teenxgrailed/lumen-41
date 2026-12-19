import { NextRequest, NextResponse } from "next/server";

import { authenticateConnectorRequest } from "@/services/connectors/auth";
import { getProjectAiPrompt } from "@/services/projects/ai-prompt";
import { WorkspaceRole } from "@prisma/client";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { logger } from "@/lib/logger";

const LOG_SOURCE = "project-ai-prompt-route";
type RouteContext = { params: Promise<{ id: string }> };

/**
 * The project's ready prompt for an outside AI ("Chat with AI"), with launch
 * links. Session (the app) or bearer token (agents, scripts, MCP clients).
 */
export async function GET(request: NextRequest, { params }: RouteContext) {
  try {
    const bearer = request.headers
      .get("authorization")
      ?.toLowerCase()
      .startsWith("bearer ");
    const auth = bearer
      ? await authenticateConnectorRequest(request, WorkspaceRole.VIEWER)
      : await authenticateRequest(request, LOG_SOURCE, {
          requiredRole: WorkspaceRole.VIEWER,
        });
    if ("response" in auth && auth.response) return auth.response;

    const { id } = await params;
    const result = await getProjectAiPrompt(
      auth.userId as string,
      auth.workspace,
      id
    );
    if (!result) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    logger.error(
      "Failed to build project AI prompt",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return NextResponse.json(
      { error: "Failed to build the prompt" },
      { status: 500 }
    );
  }
}
