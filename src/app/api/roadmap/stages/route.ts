import { NextRequest, NextResponse } from "next/server";

import { RoadmapError, makeStages } from "@/services/roadmap/service";
import { WorkspaceRole } from "@prisma/client";
import { z } from "zod";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { projectRoadmapEnabled } from "@/lib/feature-flags";
import { logger } from "@/lib/logger";

const LOG_SOURCE = "roadmap-stages-route";
const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" } as const;

/** Stages made from a list of tasks (each becomes a stage): as many as a roadmap holds. */
const MAX_STAGES = 200;
/** The members of a group (one stage): as many as the Roadmap reads of a project. */
const MAX_TASKS = 5000;

const body = z
  .object({
    projectId: z.string().min(1),
    taskIds: z.array(z.string().min(1)).min(1).max(MAX_STAGES).optional(),
    groups: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(160),
            taskIds: z.array(z.string().min(1)).max(MAX_TASKS),
          })
          .strict()
      )
      .min(1)
      .max(50)
      .optional(),
  })
  .strict()
  .refine((v) => !(v.taskIds && v.groups), {
    message: "Send groups or taskIds, not both",
  })
  .refine(
    (v) =>
      (v.groups ?? []).reduce((n, g) => n + g.taskIds.length, 0) <= MAX_TASKS,
    { message: "Too many tasks in one save" }
  );

/**
 * `POST /api/roadmap/stages` `{ projectId, taskIds? | groups? }`: make many tasks
 * of a project stages in one write (`isMilestone` on, `roadmapOrder` in the
 * order given). Without `taskIds`, the project's plan board is read: its chained
 * tasks become the stages, in chain order. With `groups` (`[{ title, taskIds }]`)
 * each group becomes a new stage with these tasks (`roadmapStageId`).
 * Answers `{ marked, created?, linked?, from, roadmap }`.
 * Behind the `project_roadmap` flag (404 while it is off).
 */
export async function POST(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE, {
    requiredRole: WorkspaceRole.EDITOR,
  });
  if ("response" in auth && auth.response) return auth.response;
  if (!(await projectRoadmapEnabled(auth.userId))) {
    return NextResponse.json({ error: "disabled" }, { status: 404 });
  }
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !auth.workspace) {
    return NextResponse.json(
      {
        error: "invalid_input",
        issues: parsed.success ? [] : parsed.error.issues,
      },
      { status: 400 }
    );
  }
  try {
    return NextResponse.json(
      await makeStages(auth.userId, auth.workspace, parsed.data),
      { headers: NO_STORE }
    );
  } catch (error) {
    if (error instanceof RoadmapError) {
      return NextResponse.json(
        { error: error.code, message: error.message },
        { status: error.status, headers: NO_STORE }
      );
    }
    logger.error(
      "Roadmap stages request failed",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return NextResponse.json(
      { error: "internal_error" },
      { status: 500, headers: NO_STORE }
    );
  }
}
