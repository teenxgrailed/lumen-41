import { NextRequest, NextResponse } from "next/server";

import { WorkspaceRole } from "@prisma/client";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { projectRoadmapEnabled } from "@/lib/feature-flags";

const LOG_SOURCE = "roadmap-nav";

/**
 * Whether the Roadmap exists for this person (the `project_roadmap` flag). The
 * sidebar asks on every load, so an account without the flag gets a plain
 * `{ enabled: false }`, never an error. Session auth only.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE, {
    requiredRole: WorkspaceRole.VIEWER,
  });
  if ("response" in auth && auth.response) return auth.response;
  return NextResponse.json(
    { enabled: await projectRoadmapEnabled(auth.userId) },
    { headers: { "Cache-Control": "no-store" } }
  );
}
