import { NextRequest, NextResponse } from "next/server";

import { blockingAccess } from "@/services/blocking/store";
import { WorkspaceRole } from "@prisma/client";

import { routeErrorResponse } from "@/lib/api/route-error";
import { authenticateRequest } from "@/lib/auth/api-auth";

const LOG_SOURCE = "BlockingAccessAPI";

/**
 * GET /api/blocking/access -> { state: "on" | "upgrade" | "off" }
 * Whether Settings shows focus blocking: "off" with the flag off, "upgrade" on
 * Free. Always 200, so a page without the feature does not log failed requests.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE, {
    requiredRole: WorkspaceRole.VIEWER,
  });
  if ("response" in auth && auth.response) return auth.response;
  try {
    const access = await blockingAccess(auth.userId as string);
    const state = access.allowed
      ? "on"
      : access.reason === "upgrade_required"
        ? "upgrade"
        : "off";
    return NextResponse.json(
      { state },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return routeErrorResponse(
      error,
      "Failed to read blocking access",
      LOG_SOURCE
    );
  }
}
