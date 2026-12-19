import { NextRequest, NextResponse } from "next/server";

import { OpError, runOp } from "@/services/ops";
import { opErrorResponse } from "@/services/ops/http";
import {
  COVER_MAX_BYTES,
  CoverError,
  validateCover,
} from "@/services/projects/cover";
import { WorkspaceRole } from "@prisma/client";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { workspaceDataScopeWhere } from "@/lib/auth/workspace-auth";
import { prisma } from "@/lib/prisma";
import { accountRule, enforceRateLimits } from "@/lib/security/rate-limit";

const LOG_SOURCE = "project-cover-api";
/** Multipart framing around the file. */
const FORM_OVERHEAD_BYTES = 64 * 1024;
type RouteContext = { params: Promise<{ id: string }> };

/** GET: the cover bytes. Anyone who can see the project can read it. */
export async function GET(request: NextRequest, { params }: RouteContext) {
  const auth = await authenticateRequest(request, LOG_SOURCE);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const project = await prisma.project.findFirst({
    where: { id, ...workspaceDataScopeWhere(auth.workspace, auth.userId) },
    select: { id: true },
  });
  const cover = project
    ? await prisma.projectCover.findUnique({ where: { projectId: id } })
    : null;
  if (!cover) {
    return NextResponse.json({ error: "No cover" }, { status: 404 });
  }
  return new NextResponse(new Uint8Array(cover.bytes), {
    headers: {
      "Content-Type": cover.mimeType,
      "Content-Length": String(cover.size),
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

/** PUT: multipart, field `file`. Only people who can edit the project. */
export async function PUT(request: NextRequest, { params }: RouteContext) {
  const auth = await authenticateRequest(request, LOG_SOURCE, {
    requiredRole: WorkspaceRole.EDITOR,
  });
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > COVER_MAX_BYTES + FORM_OVERHEAD_BYTES) {
    return NextResponse.json(
      { error: "A cover must be 1 MB or smaller", code: "too_large" },
      { status: 413 }
    );
  }
  const limited = await enforceRateLimits(
    [accountRule(auth.userId, "project-cover:account", 30, 60)],
    { route: "/api/projects/[id]/cover", userId: auth.userId }
  );
  if (limited) return limited;
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size <= 0) {
      throw new OpError("INVALID_INPUT", "Choose an image");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      validateCover(bytes);
    } catch (error) {
      if (error instanceof CoverError) {
        return NextResponse.json(
          { error: error.message, code: error.code },
          { status: error.code === "too_large" ? 413 : 400 }
        );
      }
      throw error;
    }
    const run = await runOp(
      "project.cover",
      { projectId: id, imageBase64: Buffer.from(bytes).toString("base64") },
      { userId: auth.userId, workspace: auth.workspace!, actor: "user" }
    );
    return NextResponse.json(run);
  } catch (error) {
    return opErrorResponse(error, LOG_SOURCE);
  }
}

/** DELETE: clears the cover and deletes its bytes. */
export async function DELETE(request: NextRequest, { params }: RouteContext) {
  const auth = await authenticateRequest(request, LOG_SOURCE, {
    requiredRole: WorkspaceRole.EDITOR,
  });
  if ("response" in auth) return auth.response;
  const { id } = await params;
  try {
    const run = await runOp(
      "project.cover",
      { projectId: id, imageBase64: null },
      { userId: auth.userId, workspace: auth.workspace!, actor: "user" }
    );
    return NextResponse.json(run);
  } catch (error) {
    return opErrorResponse(error, LOG_SOURCE);
  }
}
