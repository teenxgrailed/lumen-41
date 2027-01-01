import { NextRequest, NextResponse } from "next/server";

import {
  mcpResource,
  mcpResourceMetadata,
  mcpShortResource,
} from "@/lib/mcp-config";

type RouteContext = { params: Promise<{ path?: string[] }> };

/**
 * RFC 9728 protected resource metadata for the remote MCP server.
 *
 * Served at `/.well-known/oauth-protected-resource` and at the path-suffixed
 * form for the canonical resource (`…/oauth-protected-resource/mcp`), on the
 * MCP host and on the app host; `…/claude` describes the short-list address.
 * OAuth clients connect to one of the two. The app host's `/api/mcp` runs the same handler and accepts
 * the same tokens (and personal ones); it simply has no metadata of its own.
 */
export async function GET(_request: NextRequest, { params }: RouteContext) {
  const { path = [] } = await params;
  const suffix = path.join("/");
  const resource = [mcpResource(), mcpShortResource()].find(
    (url) => !suffix || new URL(url).pathname === `/${suffix}`
  );
  if (!resource) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json(mcpResourceMetadata(resource), {
    headers: {
      "Cache-Control": "public, max-age=3600",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    },
  });
}
