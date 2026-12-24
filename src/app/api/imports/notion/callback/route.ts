import { NextRequest, NextResponse } from "next/server";

import {
  NotionApiError,
  encodeNotionTokens,
  exchangeNotionCode,
  getNotionOAuthConfig,
  notionRedirectUri,
} from "@/services/imports/notion/client";
import {
  IMPORT_STATE_COOKIE,
  createImportRun,
  findActiveImportRun,
  importsEnabled,
  verifyImportOAuthState,
} from "@/services/imports/service";
import { WorkspaceRole } from "@prisma/client";

import { authenticateRequest } from "@/lib/auth/api-auth";
import {
  WorkspaceAuthorizationError,
  resolveWorkspaceAccess,
} from "@/lib/auth/workspace-auth";
import { logger } from "@/lib/logger";
import { publicAppUrl } from "@/lib/public-url";

const LOG_SOURCE = "NotionImportCallback";

function backToSettings(request: NextRequest, result: string) {
  const url = publicAppUrl("/settings", request);
  url.searchParams.set("import", result);
  url.hash = "data";
  const response = NextResponse.redirect(url);
  response.cookies.set(IMPORT_STATE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/imports",
    maxAge: 0,
  });
  return response;
}

/**
 * Browser step two: Notion sends the person back with `code` and `state`
 * (or `error=access_denied` when they cancel). The state must be signed for
 * this session's user, made for Notion, and match the nonce cookie; then the
 * code becomes a token, the token goes (encrypted) onto a new run, and the
 * run is queued. The person lands on Settings -> Data.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE);
  if ("response" in auth) return auth.response;

  const verified = verifyImportOAuthState(
    request.nextUrl.searchParams.get("state"),
    auth.userId,
    request.cookies.get(IMPORT_STATE_COOKIE)?.value,
    "notion"
  );
  // Nothing is exchanged or written; a person who sat on the consent screen
  // past the state's ten minutes lands in Settings, not on a JSON error.
  if (!verified) return backToSettings(request, "notion-expired");
  const refused = request.nextUrl.searchParams.get("error");
  if (refused) {
    return backToSettings(
      request,
      refused === "access_denied" ? "notion-denied" : "notion-failed"
    );
  }
  const code = request.nextUrl.searchParams.get("code");
  const config = getNotionOAuthConfig();
  if (!code || !config || !(await importsEnabled(auth.userId))) {
    return backToSettings(request, "notion-failed");
  }

  try {
    await resolveWorkspaceAccess({
      userId: auth.userId,
      requestedWorkspaceId: verified.workspaceId,
      requiredRole: WorkspaceRole.EDITOR,
    });
  } catch (error) {
    if (error instanceof WorkspaceAuthorizationError) {
      return backToSettings(request, "notion-failed");
    }
    throw error;
  }

  try {
    if (await findActiveImportRun(auth.userId, "notion")) {
      return backToSettings(request, "notion-running");
    }
    const tokens = await exchangeNotionCode(
      config,
      code,
      notionRedirectUri(request)
    );
    const run = await createImportRun({
      userId: auth.userId,
      workspaceId: verified.workspaceId,
      source: "notion",
      token: encodeNotionTokens(tokens),
    });
    return backToSettings(
      request,
      run.status === "failed" ? "notion-failed" : "notion-started"
    );
  } catch (error) {
    await logger.error(
      "Notion import could not start",
      {
        error: error instanceof Error ? error.message : String(error),
        code: error instanceof NotionApiError ? error.code : null,
      },
      LOG_SOURCE
    );
    return backToSettings(request, "notion-failed");
  }
}
