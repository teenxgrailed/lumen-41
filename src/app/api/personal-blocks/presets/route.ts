import { NextRequest, NextResponse } from "next/server";

import { WorkspaceRole } from "@prisma/client";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { personalPresetsVisible } from "@/lib/feature-flags";

const LOG_SOURCE = "personal-presets-visible";

/**
 * Whether the one-tap personal time presets (Lunch, Break, Walk, ...) are
 * drawn for this person (the `personal_presets_visible` flag, off normally).
 * Only the preset lists depend on it: personal time, its API and the MCP tools
 * work either way. A failed read is "hidden", never an error. Session auth only.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE, {
    requiredRole: WorkspaceRole.VIEWER,
  });
  if (auth.response) return auth.response;
  return NextResponse.json(
    { visible: await personalPresetsVisible(auth.userId) },
    { headers: { "Cache-Control": "no-store" } }
  );
}
