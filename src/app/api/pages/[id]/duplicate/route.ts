import { NextRequest, NextResponse } from "next/server";

import { duplicatePage } from "@/services/pages/page-service";
import { PageAccessRole, WorkspaceRole } from "@prisma/client";

import { routeErrorResponse } from "@/lib/api/route-error";
import { authenticateRequest } from "@/lib/auth/api-auth";
import { resolvePageAccess } from "@/lib/auth/page-auth";

const LOG_SOURCE = "PageDuplicateAPI";
type RouteContext = { params: Promise<{ id: string }> };

/** Copies a page (title, icon, cover, style, parent, project, body blocks). */
export async function POST(request: NextRequest, { params }: RouteContext) {
  const auth = await authenticateRequest(request, LOG_SOURCE, {
    requiredRole: WorkspaceRole.EDITOR,
  });
  if ("response" in auth) return auth.response;
  const { id } = await params;
  try {
    if (!(await resolvePageAccess(auth, id, PageAccessRole.VIEWER))) {
      return NextResponse.json(
        { error: "Page access denied" },
        { status: 403 }
      );
    }
    const page = await duplicatePage(auth, id);
    if (!page)
      return NextResponse.json({ error: "Page not found" }, { status: 404 });
    return NextResponse.json({ page }, { status: 201 });
  } catch (error) {
    return routeErrorResponse(
      error,
      "Failed to duplicate page",
      LOG_SOURCE,
      "Could not duplicate page."
    );
  }
}
