import { NextRequest } from "next/server";

import {
  handleMcpRequest,
  methodNotAllowed,
} from "@/services/connectors/mcp/endpoint";
import { FULL_SURFACE } from "@/services/connectors/mcp/surface";

/**
 * Remote MCP endpoint (Streamable HTTP, stateless, JSON responses only).
 *
 * Served at the canonical resource `https://mcp.needt.app/mcp` (the
 * middleware rewrites that host's `/mcp` here) and, for clients that send a
 * personal token in a header, at `https://use.needt.app/api/mcp`:
 *
 *   claude mcp add --transport http needt https://use.needt.app/api/mcp \
 *     --header "Authorization: Bearer needt_…"
 *
 * The JSON-RPC layer is written by hand (`src/services/connectors/mcp/`):
 * stateless JSON mode needs only initialize, ping, tools/list and tools/call.
 * JSON-RPC batches are refused (removed from MCP in 2025-06-18).
 */

export const GET = async () => methodNotAllowed();
export const DELETE = async () => methodNotAllowed();

export async function POST(request: NextRequest) {
  return handleMcpRequest(request, FULL_SURFACE, "/api/mcp");
}
