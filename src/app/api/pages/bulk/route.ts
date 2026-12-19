import { NextRequest, NextResponse } from "next/server";

import { restorePage, updatePage } from "@/services/pages/page-service";
import { WorkspaceRole } from "@prisma/client";
import { z } from "zod";

import { routeErrorResponse } from "@/lib/api/route-error";
import { authenticateRequest } from "@/lib/auth/api-auth";
import { logger } from "@/lib/logger";
import { parentsFirst } from "@/lib/pages/parents-first";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "PagesBulkAPI";

export const BULK_PAGE_ACTIONS = [
  "pin",
  "unpin",
  "trash",
  "restore",
  "move",
  "reorder",
] as const;

const bulkSchema = z
  .object({
    ids: z
      .array(z.string().min(1))
      .min(1)
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length, "ids must be unique"),
    action: z.enum(BULK_PAGE_ACTIONS),
    projectId: z.string().min(1).nullable().optional(),
    positions: z.record(z.string(), z.number().finite()).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.action === "move" && value.projectId === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["projectId"],
        message: "projectId is required for move (null removes the project)",
      });
    }
    if (value.action === "reorder") {
      if (!value.positions) {
        ctx.addIssue({
          code: "custom",
          path: ["positions"],
          message: "positions is required for reorder",
        });
      } else {
        for (const id of value.ids) {
          if (typeof value.positions[id] !== "number") {
            ctx.addIssue({
              code: "custom",
              path: ["positions", id],
              message: "every id needs a position",
            });
          }
        }
      }
    }
  });

type BulkBody = z.infer<typeof bulkSchema>;

/**
 * One change to many pages. Every id goes through the same checks as a single
 * PATCH (access role, project scope, parent rules); one failing does not stop
 * the others, it is reported in `failed`.
 */
export async function POST(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE, {
    requiredRole: WorkspaceRole.EDITOR,
  });
  if ("response" in auth) return auth.response;
  try {
    const parsed = bulkSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message ?? "Invalid request",
          issues: parsed.error.issues,
        },
        { status: 400 }
      );
    }
    const body: BulkBody = parsed.data;
    const updated: string[] = [];
    const failed: { id: string; error: string }[] = [];
    // Restoring a page whose parent is still in Trash detaches it, so a
    // batch is restored parents first (an Undo of a trashed tree keeps it).
    const ids =
      body.action === "restore"
        ? parentsFirst(
            await prisma.page.findMany({
              where: { id: { in: body.ids } },
              select: { id: true, parentId: true },
            }),
            body.ids
          )
        : body.ids;
    for (const id of ids) {
      try {
        const result = await applyOne(auth, id, body);
        if (result) updated.push(id);
        else failed.push({ id, error: "Page not found or access denied" });
      } catch (error) {
        logger.warn(
          "Bulk page change failed",
          { error: error instanceof Error ? error.message : String(error), id },
          LOG_SOURCE
        );
        failed.push({
          id,
          error: error instanceof Error ? error.message : "Update failed",
        });
      }
    }
    return NextResponse.json({ updated, failed });
  } catch (error) {
    return routeErrorResponse(
      error,
      "Failed bulk page change",
      LOG_SOURCE,
      "Could not update the pages."
    );
  }
}

function applyOne(
  auth: Parameters<typeof updatePage>[0],
  id: string,
  body: BulkBody
) {
  switch (body.action) {
    case "pin":
      return updatePage(auth, id, { isFavorite: true });
    case "unpin":
      return updatePage(auth, id, { isFavorite: false });
    case "trash":
      return updatePage(auth, id, { trashed: true });
    case "restore":
      return restorePage(auth, id);
    case "move":
      return updatePage(auth, id, { projectId: body.projectId ?? null });
    case "reorder":
      return updatePage(auth, id, { position: body.positions?.[id] });
  }
}
