import { NextRequest } from "next/server";

import {
  handleMcpRequest,
  methodNotAllowed,
} from "@/services/connectors/mcp/endpoint";
import { SHORT_SURFACE } from "@/services/connectors/mcp/short-list";

/**
 * The MCP server with the short list of tools, `https://mcp.needt.app/claude`:
 * what a person adding Needt from the Claude directory connects to. Same code,
 * sign-in, tokens and limits as `/api/mcp`.
 */
export const GET = async () => methodNotAllowed();
export const DELETE = async () => methodNotAllowed();

export async function POST(request: NextRequest) {
  return handleMcpRequest(request, SHORT_SURFACE, "/api/mcp/claude");
}
