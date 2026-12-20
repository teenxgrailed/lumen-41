import { NextRequest, NextResponse } from "next/server";

import {
  RoadmapError,
  type RoadmapSetInput,
  getRoadmap,
  setRoadmap,
} from "@/services/roadmap/service";
import { WorkspaceRole } from "@prisma/client";
import { z } from "zod";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { projectRoadmapEnabled } from "@/lib/feature-flags";
import { logger } from "@/lib/logger";
import { ROADMAP_SOURCES } from "@/lib/needt3/roadmap-stages";

const LOG_SOURCE = "roadmap-route";
const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" } as const;

const source = z.enum(ROADMAP_SOURCES);

const setBody = z
  .object({
    source,
    projectId: z.string().min(1).nullish(),
    pin: z.string().min(1).nullable().optional(),
    styles: z
      .record(z.string().min(1), z.number().int().min(1).max(6).nullable())
      .optional(),
    order: z.array(z.string().min(1)).max(200).optional(),
  })
  .strict();

function failure(error: unknown) {
  if (error instanceof RoadmapError) {
    return NextResponse.json(
      { error: error.code, message: error.message },
      { status: error.status, headers: NO_STORE }
    );
  }
  logger.error(
    "Roadmap request failed",
    { error: error instanceof Error ? error.message : String(error) },
    LOG_SOURCE
  );
  return NextResponse.json(
    { error: "internal_error" },
    { status: 500, headers: NO_STORE }
  );
}

/**
 * `GET /api/roadmap?source=project|projects|goals[&projectId=]`: the stages of
 * one roadmap, each `done | current | next | blocked`, computed fresh. Behind
 * the `project_roadmap` flag (404 while it is off).
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE, {
    requiredRole: WorkspaceRole.VIEWER,
  });
  if ("response" in auth && auth.response) return auth.response;
  if (!(await projectRoadmapEnabled(auth.userId))) {
    return NextResponse.json({ error: "disabled" }, { status: 404 });
  }
  const params = request.nextUrl.searchParams;
  const parsed = source.safeParse(params.get("source") ?? "projects");
  if (!parsed.success || !auth.workspace) {
    return NextResponse.json({ error: "invalid_source" }, { status: 400 });
  }
  try {
    return NextResponse.json(
      await getRoadmap(auth.userId, auth.workspace, {
        source: parsed.data,
        projectId: params.get("projectId"),
      }),
      { headers: NO_STORE }
    );
  } catch (error) {
    return failure(error);
  }
}

/**
 * `PATCH /api/roadmap` `{ source, projectId?, pin?, styles?, order? }`: pin the
 * current stage (null unpins), set a stage's folder look 1..6 (null resets it)
 * or reorder the stages. Returns the new roadmap.
 */
export async function PATCH(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE, {
    requiredRole: WorkspaceRole.EDITOR,
  });
  if ("response" in auth && auth.response) return auth.response;
  if (!(await projectRoadmapEnabled(auth.userId))) {
    return NextResponse.json({ error: "disabled" }, { status: 404 });
  }
  const body = setBody.safeParse(await request.json().catch(() => null));
  if (!body.success || !auth.workspace) {
    return NextResponse.json(
      { error: "invalid_input", issues: body.success ? [] : body.error.issues },
      { status: 400 }
    );
  }
  try {
    return NextResponse.json(
      await setRoadmap(auth.userId, auth.workspace, body.data as RoadmapSetInput),
      { headers: NO_STORE }
    );
  } catch (error) {
    return failure(error);
  }
}
