import {
  COVER_MAX_BYTES,
  CoverError,
  clearCover,
  coverSnapshot,
  writeCover,
} from "@/services/projects/cover";
import { z } from "zod";

import { OpError } from "../errors";
import {
  findScopedProject,
  iso,
  publishTasksUpdated,
  touched,
} from "../helpers";
import { defineOp } from "../types";

const projectId = z.string().min(1);
/** One of the six folder looks, or null for Auto. */
const folderStyle = z.number().int().min(1).max(6).nullable();

function projectView(project: {
  id: string;
  name: string;
  description: string | null;
  color: string | null;
  icon: string | null;
  status: string;
  folderStyle?: number | null;
  coverUrl?: string | null;
  updatedAt: Date;
}) {
  return {
    id: project.id,
    name: project.name,
    description: project.description,
    color: project.color,
    icon: project.icon,
    status: project.status,
    folderStyle: project.folderStyle ?? null,
    coverUrl: project.coverUrl ?? null,
    updatedAt: iso(project.updatedAt),
    href: `/projects/${project.id}`,
  };
}

export const projectCreate = defineOp({
  name: "project.create",
  description: "Create a project. Undo archives it.",
  risk: "reversible",
  input: z
    .object({
      name: z.string().trim().min(1).max(120),
      description: z.string().max(5000).optional(),
      color: z.string().max(32).optional(),
      icon: z.string().max(64).optional(),
    })
    .strict(),
  async run(ctx, input) {
    const project = await ctx.tx.project.create({
      data: {
        userId: ctx.userId,
        workspaceId: ctx.workspaceId,
        name: input.name,
        description: input.description,
        color: input.color,
        icon: input.icon,
      },
    });
    return {
      result: { project: projectView(project) },
      before: null,
      inverse: { op: "project.archive", input: { projectId: project.id } },
      touched: [touched("project", project, null)],
      afterCommit: [publishTasksUpdated(ctx.userId)],
    };
  },
});

export const projectArchive = defineOp({
  name: "project.archive",
  description:
    "Archive a project. Its tasks stay as they are. Undo restores the previous status.",
  risk: "reversible",
  input: z.object({ projectId }).strict(),
  async run(ctx, input) {
    const project = await findScopedProject(ctx, input.projectId);
    if (project.status === "archived") {
      return { result: { project: projectView(project), changed: false } };
    }
    const updated = await ctx.tx.project.update({
      where: { id: project.id },
      data: { status: "archived" },
    });
    return {
      result: { project: projectView(updated), changed: true },
      before: { status: project.status },
      inverse: {
        op: "project.restore",
        input: { projectId: project.id, status: project.status },
      },
      touched: [touched("project", updated, project)],
      afterCommit: [publishTasksUpdated(ctx.userId)],
    };
  },
});

export const projectUpdate = defineOp({
  name: "project.update",
  description:
    "Change a project: name, description, color, icon, folderStyle (1-6 picks one of the six folder looks, null is Auto), or archived (true archives it, false brings it back). Its tasks stay as they are. Undo writes the previous values back.",
  risk: "reversible",
  input: z
    .object({
      projectId,
      name: z.string().trim().min(1).max(120).optional(),
      description: z.string().max(5000).nullable().optional(),
      color: z.string().max(32).nullable().optional(),
      icon: z.string().max(64).nullable().optional(),
      folderStyle: folderStyle.optional(),
      archived: z.boolean().optional(),
    })
    .strict()
    .refine((value) => Object.keys(value).length > 1, {
      message: "Nothing to update",
    }),
  async run(ctx, input) {
    const project = await findScopedProject(ctx, input.projectId);
    const data: Record<string, unknown> = {};
    for (const key of [
      "name",
      "description",
      "color",
      "icon",
      "folderStyle",
    ] as const) {
      if (input[key] !== undefined && input[key] !== project[key]) {
        data[key] = input[key];
      }
    }
    if (input.archived !== undefined) {
      const status = input.archived ? "archived" : "active";
      if (status !== project.status) data.status = status;
    }
    if (!Object.keys(data).length) {
      return { result: { project: projectView(project), changed: false } };
    }
    const updated = await ctx.tx.project.update({
      where: { id: project.id },
      data,
    });
    const previous: Record<string, unknown> = {};
    for (const key of Object.keys(data)) {
      previous[key] = (project as unknown as Record<string, unknown>)[key];
    }
    return {
      result: { project: projectView(updated), changed: true },
      before: previous,
      inverse: {
        op: "project.restore",
        input: { projectId: project.id, ...previous },
      },
      touched: [touched("project", updated, project)],
      afterCommit: [publishTasksUpdated(ctx.userId)],
    };
  },
});

/** Inverse-only: writes a project's previous status back. */
export const projectRestore = defineOp({
  name: "project.restore",
  description: "Write a stored project status back. Used only by undo.",
  risk: "reversible",
  internal: true,
  input: z
    .object({
      projectId,
      status: z.string().min(1).optional(),
      name: z.string().min(1).max(120).optional(),
      description: z.string().max(5000).nullable().optional(),
      color: z.string().max(32).nullable().optional(),
      icon: z.string().max(64).nullable().optional(),
      folderStyle: folderStyle.optional(),
    })
    .strict(),
  async run(ctx, input) {
    const project = await findScopedProject(ctx, input.projectId);
    if (input.status && !["active", "archived"].includes(input.status)) {
      throw new OpError("INVALID_INPUT", "Unknown project status");
    }
    const { projectId: _id, ...fields } = input;
    void _id;
    const updated = await ctx.tx.project.update({
      where: { id: project.id },
      data: fields,
    });
    const previous: Record<string, unknown> = {};
    for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
      previous[key] = project[key];
    }
    return {
      result: { project: projectView(updated) },
      before: previous,
      inverse: {
        op: "project.restore",
        input: { projectId: project.id, ...previous },
      },
      touched: [touched("project", updated, project)],
      afterCommit: [publishTasksUpdated(ctx.userId)],
    };
  },
});

/** Base64 length of a cover at the size cap, with room for padding. */
const COVER_BASE64_MAX = Math.ceil((COVER_MAX_BYTES * 4) / 3) + 8;

export const projectCover = defineOp({
  name: "project.cover",
  description:
    "Set or clear a project's cover image (JPEG, PNG or WebP, at most 1 MB, checked by content). imageBase64 is the file; null clears the cover. Undo writes the previous cover back.",
  risk: "reversible",
  input: z
    .object({
      projectId,
      imageBase64: z.string().max(COVER_BASE64_MAX).nullable(),
    })
    .strict(),
  async run(ctx, input) {
    const project = await findScopedProject(ctx, input.projectId);
    const previous = await coverSnapshot(ctx.tx, project.id);
    if (input.imageBase64 === null && !project.coverUrl && !previous) {
      return { result: { project: projectView(project), changed: false } };
    }
    try {
      if (input.imageBase64 === null) {
        await clearCover(ctx.tx, project.id);
      } else {
        await writeCover(
          ctx.tx,
          project.id,
          Buffer.from(input.imageBase64, "base64")
        );
      }
    } catch (error) {
      if (error instanceof CoverError) {
        throw new OpError("INVALID_INPUT", error.message);
      }
      throw error;
    }
    const updated = await ctx.tx.project.findUniqueOrThrow({
      where: { id: project.id },
    });
    return {
      result: { project: projectView(updated), changed: true },
      before: { cover: previous ? "set" : null },
      inverse: {
        op: "project.cover",
        input: { projectId: project.id, imageBase64: previous },
      },
      touched: [touched("project", updated, project)],
      afterCommit: [publishTasksUpdated(ctx.userId)],
    };
  },
});

export const projectOps = [
  projectCover,
  projectCreate,
  projectUpdate,
  projectArchive,
  projectRestore,
];
