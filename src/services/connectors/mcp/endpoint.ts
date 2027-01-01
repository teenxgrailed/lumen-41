import { NextRequest, NextResponse } from "next/server";

import "@/services/agent-hub/register";
import {
  authenticateBearer,
  hasScopes,
  insufficientScopeResponse,
} from "@/services/connectors/bearer";
import {
  MCP_ADMIN_LIMIT_PER_MINUTE,
  adminCallAllowed,
} from "@/services/connectors/mcp/admin-tools";
import {
  batchRejectedResponse,
  handleMcpMessage,
  hubToolHidden,
  parseErrorResponse,
  toolCallOf,
} from "@/services/connectors/mcp/server";
import type { McpSurface } from "@/services/connectors/mcp/surface";
import { isWriteCall, requiredScopes } from "@/services/connectors/mcp/tools";

import {
  ADMIN_READ_SCOPE,
  bearerChallenge,
  mcpResource,
} from "@/lib/mcp-config";
import { publicAppUrl } from "@/lib/public-url";
import {
  accountRule,
  enforceRateLimits,
  ipRule,
} from "@/lib/security/rate-limit";

/**
 * The HTTP side of the MCP server, shared by the addresses that serve it. Each
 * shows its own list of tools (`McpSurface`) and challenges for its own
 * resource; the checks and limits are the same, and the limits are counted
 * together.
 */

const MAX_BODY_BYTES = 256 * 1024;

/** Per person, every call. */
export const MCP_USER_LIMIT_PER_MINUTE = 120;
/** Per person, calls to tools that change something. */
export const MCP_WRITE_LIMIT_PER_MINUTE = 30;
/**
 * Per IP. Generous on purpose: claude.ai and ChatGPT call from a few shared
 * egress addresses, so one IP carries many people.
 */
export const MCP_IP_LIMIT_PER_MINUTE = 600;

function jsonRpcError(status: number, message: string, headers?: HeadersInit) {
  return NextResponse.json(
    { jsonrpc: "2.0", id: null, error: { code: -32000, message } },
    { status, headers }
  );
}

/**
 * A rate-limited answer a model can act on. The limiter's own 429 carries
 * `Retry-After`, but most MCP clients show only the JSON-RPC body, so the wait
 * is stated there too, and a tool call gets it as a tool result (not a
 * transport failure) so the model retries after the wait instead of giving up.
 */
function rateLimited(
  limited: NextResponse,
  body: unknown,
  isToolCall: boolean
) {
  const retryAfter = Math.max(
    1,
    Number(limited.headers.get("Retry-After")) || 1
  );
  const message = `Rate limit reached. Wait ${retryAfter} second${retryAfter === 1 ? "" : "s"} and repeat this call; nothing was changed. A call that takes several ids or items counts as one change.`;
  const id =
    body && typeof body === "object" && "id" in body
      ? ((body as { id?: unknown }).id ?? null)
      : null;
  const headers = { "Retry-After": String(retryAfter) };
  if (isToolCall) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  status: 429,
                  error: "RATE_LIMITED",
                  message,
                  retryAfterSeconds: retryAfter,
                },
                null,
                2
              ),
            },
          ],
        },
      },
      { status: 200, headers }
    );
  }
  return jsonRpcError(429, message, headers);
}

function unauthorized(resource: string) {
  return jsonRpcError(401, "Unauthorized", {
    "WWW-Authenticate": bearerChallenge(resource),
  });
}

export function methodNotAllowed() {
  return jsonRpcError(405, "Method not allowed", { Allow: "POST" });
}

/** Origins a browser-based client may call from: the app and the MCP host. */
function allowedOrigin(origin: string, request: NextRequest) {
  return (
    origin === publicAppUrl("/", request).origin ||
    origin === new URL(mcpResource()).origin
  );
}

export async function handleMcpRequest(
  request: NextRequest,
  surface: McpSurface,
  /** The route's path, for the rate limit log. */
  route: string
) {
  // Browsers attach Origin; a page on another site must not drive this
  // endpoint even if it somehow holds a token (DNS-rebinding guard).
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigin(origin, request)) {
    return jsonRpcError(403, "Forbidden origin");
  }

  const ipLimited = await enforceRateLimits(
    [ipRule(request, "mcp:ip", MCP_IP_LIMIT_PER_MINUTE, 60)],
    { route }
  );
  if (ipLimited) return ipLimited;

  const auth = await authenticateBearer(request);
  if (!auth) return unauthorized(surface.resource());

  const userLimited = await enforceRateLimits(
    [accountRule(auth.userId, "mcp:user", MCP_USER_LIMIT_PER_MINUTE, 60)],
    { route, userId: auth.userId }
  );
  if (userLimited) {
    return userLimited.status === 429
      ? rateLimited(userLimited, null, false)
      : userLimited;
  }

  // Refuse an oversized body before reading it, then measure what came in
  // bytes (a declared length can be absent or wrong).
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) {
    return jsonRpcError(413, "Request too large");
  }
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    return jsonRpcError(413, "Request too large");
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json(parseErrorResponse(), { status: 400 });
  }
  if (Array.isArray(body)) {
    return NextResponse.json(batchRejectedResponse(), { status: 400 });
  }

  let call = toolCallOf(body, surface);
  // A hub tool does not exist for an account without the flag: skip the scope
  // and limit checks so the answer is the same method-not-found as any
  // unknown method and the call leaves no trace.
  if (call && (await hubToolHidden(call.tool, auth.userId))) call = null;
  if (call) {
    const needed = requiredScopes(call.tool, call.args, auth);
    if (!hasScopes(auth, needed)) {
      return insufficientScopeResponse(needed, surface.resource());
    }
    if (needed.includes(ADMIN_READ_SCOPE)) {
      // The scope was granted to an admin; the role is read again on every
      // call, so a demoted or deactivated admin is refused at once.
      if (!(await adminCallAllowed({ userId: auth.userId, auth }))) {
        return jsonRpcError(403, "Forbidden: admin role required");
      }
      const adminLimited = await enforceRateLimits(
        [accountRule(auth.userId, "mcp:admin", MCP_ADMIN_LIMIT_PER_MINUTE, 60)],
        { route, userId: auth.userId }
      );
      if (adminLimited) return adminLimited;
    }
    if (isWriteCall(call.tool, call.args)) {
      const writeLimited = await enforceRateLimits(
        [accountRule(auth.userId, "mcp:write", MCP_WRITE_LIMIT_PER_MINUTE, 60)],
        { route, userId: auth.userId }
      );
      if (writeLimited) {
        return writeLimited.status === 429
          ? rateLimited(writeLimited, body, true)
          : writeLimited;
      }
    }
  }

  const response = await handleMcpMessage(
    {
      request,
      userId: auth.userId,
      auth,
      withoutQuitHabits: surface.withoutQuitHabits,
    },
    body,
    surface
  );
  if (!response) return new NextResponse(null, { status: 202 });
  return NextResponse.json(response);
}
