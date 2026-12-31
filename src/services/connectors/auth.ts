import { NextRequest, NextResponse } from "next/server";

// Makes bearer auth understand agent hub tokens on every /api/connect/* route.
import "@/services/agent-hub/register";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { getEmailVerificationStatus } from "@/lib/auth/email-verification-access";
import {
  type WorkspaceAccess,
  WorkspaceAuthorizationError,
  requestedWorkspaceId,
  resolveWorkspaceAccess,
} from "@/lib/auth/workspace-auth";
import { bearerChallenge } from "@/lib/mcp-config";
import type { McpScope } from "@/lib/mcp-config";
import { prisma } from "@/lib/prisma";
import { accountRule, enforceRateLimits } from "@/lib/security/rate-limit";

import {
  type BearerAuth,
  authenticateBearer,
  hasScopes,
  insufficientScopeResponse,
} from "./bearer";

export { generateConnectorToken, hashConnectorToken } from "./auth-tokens";

/**
 * Invalidates the user's legacy connector token (the "Default" `needt_…`
 * bearer). The webhook settings stay; the person generates a new token and
 * reconnects their tools. Returned unawaited so it can join a transaction.
 * Named tokens go with `revokeNamedPersonalTokens` (see `revokeAllAccess`).
 */
export function revokeConnectorTokens(userId: string) {
  return prisma.connectorSettings.updateMany({
    where: { userId, tokenHash: { not: null } },
    data: {
      tokenHash: null,
      tokenPreview: null,
      tokenExpiresAt: null,
      tokenLastUsedAt: null,
    },
  });
}

export async function ensureConnectorSettings(userId: string) {
  return prisma.connectorSettings.upsert({
    where: { userId },
    update: {},
    create: { userId },
  });
}

/** The user behind an `Authorization` header, or null (any token kind). */
export async function authenticateConnectorToken(authHeader: string | null) {
  const auth = await authenticateBearer({
    headers: new Headers(authHeader ? { authorization: authHeader } : {}),
  });
  return auth?.userId ?? null;
}

/** The scope a workspace role needs: reading needs read, anything else write. */
export function scopeForRole(role: WorkspaceRole): McpScope {
  return role === WorkspaceRole.VIEWER ? "needt.read" : "needt.write";
}

/**
 * Resolves the workspace a connector call acts in. An OAuth grant is bound to
 * the workspace the person picked at consent: asking for another one is
 * refused, and asking for none means that one. Otherwise the
 * `X-Workspace-Id` header, `?workspaceId=`, or `workspaceId` (an MCP
 * tool argument, for clients that cannot send headers) picks it.
 */
export async function authorizeConnectorWorkspace(
  request: NextRequest,
  userId: string,
  requiredRole: WorkspaceRole,
  options: { workspaceId?: string; boundWorkspaceId?: string } = {}
): Promise<
  | { userId: string; workspace: WorkspaceAccess; response?: undefined }
  | { response: NextResponse; userId?: undefined; workspace?: undefined }
> {
  try {
    const verification = await getEmailVerificationStatus(userId);
    if (verification.required && !verification.verified) {
      return {
        response: NextResponse.json(
          {
            error: "Confirm your email to continue",
            code: "EMAIL_VERIFICATION_REQUIRED",
          },
          { status: 403 }
        ),
      };
    }
    const fromRequest = requestedWorkspaceId(request);
    const asked = options.workspaceId?.trim() || undefined;
    if (fromRequest && asked && fromRequest !== asked) {
      throw new WorkspaceAuthorizationError(
        "Conflicting workspace identifiers.",
        400,
        "INVALID_WORKSPACE_REQUEST"
      );
    }
    const wanted = asked ?? fromRequest;
    if (
      options.boundWorkspaceId &&
      wanted &&
      wanted !== options.boundWorkspaceId
    ) {
      throw new WorkspaceAuthorizationError(
        "This connection is limited to another workspace.",
        403,
        "WORKSPACE_ACCESS_DENIED"
      );
    }
    const workspace = await resolveWorkspaceAccess({
      userId,
      requestedWorkspaceId: options.boundWorkspaceId ?? wanted,
      requiredRole,
    });
    // With workspaces switched off everything resolves to the personal one; a
    // connection made for another workspace has nothing to act in then.
    if (
      options.boundWorkspaceId &&
      workspace.workspaceId !== options.boundWorkspaceId
    ) {
      throw new WorkspaceAuthorizationError(
        "This connection's workspace is not available.",
        403,
        "WORKSPACE_ACCESS_DENIED"
      );
    }
    return { userId, workspace };
  } catch (error) {
    if (error instanceof WorkspaceAuthorizationError) {
      return {
        response: NextResponse.json(
          { error: error.message, code: error.code },
          { status: error.status }
        ),
      };
    }
    throw error;
  }
}

/** What a connection made for one workspace may reach (see `connectionBounds`). */
export interface ConnectionBounds {
  workspaceId: string;
  /** The personal workspace, where calendar events and loose items live. */
  personal: boolean;
}

/**
 * The bounds of a connection that was made for one workspace (an OAuth grant,
 * an agent token), for data that is read by person rather than by workspace.
 * Undefined for a personal token, which follows the person everywhere, and
 * while workspaces are off, when there is only the personal one.
 */
export function connectionBounds(
  bearer: Pick<BearerAuth, "workspaceId">,
  workspace: WorkspaceAccess
): ConnectionBounds | undefined {
  if (!bearer.workspaceId || workspace.dataScope.mode !== "workspace") {
    return undefined;
  }
  return {
    workspaceId: workspace.dataScope.workspaceId,
    personal: workspace.workspaceKind === WorkspaceKind.PERSONAL,
  };
}

/** Per person, `/api/connect/*` calls that change something (as on `/api/mcp`). */
export const CONNECT_WRITE_LIMIT_PER_MINUTE = 30;

export interface ConnectorRequestOptions {
  /**
   * Scopes the call needs beyond the one its role implies, e.g. `mail.read`
   * for an op that copies mail into a task.
   */
  extraScopes?: readonly McpScope[];
  /**
   * The call changes data although the workspace is resolved at VIEWER (an
   * undo resolves the workspace the action ran in): it still needs
   * `needt.write` and counts against the write limit.
   */
  write?: boolean;
  /**
   * The answer is about the person rather than a workspace (personal time,
   * mail, focus blocking): a connection made for a shared workspace is refused.
   */
  personalData?: boolean;
}

/**
 * Authenticates a `/api/connect/*` call with any bearer kind, checks the
 * scopes it needs (the role's own, plus any `options` add), limits writes per
 * person, and resolves the workspace (bound for OAuth).
 */
export async function authenticateConnectorRequest(
  request: NextRequest,
  requiredRole: WorkspaceRole,
  options: ConnectorRequestOptions = {}
): Promise<
  | {
      userId: string;
      workspace: WorkspaceAccess;
      bearer: BearerAuth;
      bounds?: ConnectionBounds;
      response?: undefined;
    }
  | { response: NextResponse; userId?: undefined; workspace?: undefined }
> {
  const bearer = await authenticateBearer(request);
  if (!bearer) {
    return {
      response: NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: { "WWW-Authenticate": bearerChallenge() } }
      ),
    };
  }
  const needed = new Set<McpScope>([
    scopeForRole(requiredRole),
    ...(options.extraScopes ?? []),
  ]);
  if (options.write) needed.add("needt.write");
  const scopes = [...needed];
  if (!hasScopes(bearer, scopes)) {
    return { response: insufficientScopeResponse(scopes) };
  }
  if (needed.has("needt.write")) {
    const limited = await enforceRateLimits(
      [
        accountRule(
          bearer.userId,
          "connect:write",
          CONNECT_WRITE_LIMIT_PER_MINUTE,
          60
        ),
      ],
      { route: new URL(request.url).pathname, userId: bearer.userId }
    );
    if (limited) return { response: limited };
  }
  const auth = await authorizeConnectorWorkspace(
    request,
    bearer.userId,
    requiredRole,
    { boundWorkspaceId: bearer.workspaceId }
  );
  if (auth.response) return { response: auth.response };
  const bounds = connectionBounds(bearer, auth.workspace);
  if (options.personalData && bounds && !bounds.personal) {
    return {
      response: NextResponse.json(
        {
          error: "This connection is limited to a shared workspace.",
          code: "WORKSPACE_ACCESS_DENIED",
        },
        { status: 403 }
      ),
    };
  }
  return { userId: auth.userId, workspace: auth.workspace, bearer, bounds };
}
