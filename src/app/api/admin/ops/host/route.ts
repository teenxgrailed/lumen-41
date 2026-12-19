import { NextRequest, NextResponse } from "next/server";

import {
  authenticateBearer,
  hasScopes,
  insufficientScopeResponse,
} from "@/services/connectors/bearer";
import { adminCallAllowed } from "@/services/connectors/mcp/admin-tools";

import { requireAdmin } from "@/lib/auth/api-auth";
import { logger } from "@/lib/logger";
import { ADMIN_READ_SCOPE, bearerChallenge } from "@/lib/mcp-config";
import { getHostStatus } from "@/lib/ops/host-status";
import { accountRule, enforceRateLimits } from "@/lib/security/rate-limit";

export const runtime = "nodejs";

const LOG_SOURCE = "admin-ops-host-api";
const ROUTE = "/api/admin/ops/host";
const LIMIT_PER_MINUTE = 30;

/**
 * Who may read host status. A browser session goes through `requireAdmin`
 * like every other Admin route. A request carrying `Authorization: Bearer`
 * is an external tool (an agent): its token must carry `needt.admin.read`
 * (granted at OAuth consent by an admin only; a personal token never has it)
 * and its owner must be an admin right now. Returns a response to refuse, or
 * null to go on.
 */
async function authorize(request: NextRequest): Promise<NextResponse | null> {
  if (!request.headers.get("authorization")) return requireAdmin(request);

  const auth = await authenticateBearer(request);
  if (!auth) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "WWW-Authenticate": bearerChallenge() } }
    );
  }
  if (!hasScopes(auth, [ADMIN_READ_SCOPE])) {
    return insufficientScopeResponse([ADMIN_READ_SCOPE]);
  }
  if (!(await adminCallAllowed({ userId: auth.userId, auth }))) {
    logger.warn(
      "Non-admin bearer used the host status route",
      { userId: auth.userId },
      LOG_SOURCE
    );
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return enforceRateLimits(
    [accountRule(auth.userId, "admin-ops-host", LIMIT_PER_MINUTE, 60)],
    { route: ROUTE, userId: auth.userId }
  );
}

/**
 * `GET /api/admin/ops/host`: disk, memory, load and build of the host this
 * container runs on, with a verdict (`ok` ≥ 10 GB free, `low` 5–10,
 * `critical` < 5). Admin only; never part of the public `/api/health`.
 */
export async function GET(request: NextRequest) {
  const denied = await authorize(request);
  if (denied) return denied;
  try {
    return NextResponse.json(await getHostStatus(), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    logger.error(
      "Could not read host status",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return NextResponse.json(
      { error: "Could not read host status" },
      { status: 500 }
    );
  }
}
