import type { Prisma } from "@prisma/client";

import {
  type WorkspaceAccess,
  workspaceDataScopeWhere,
} from "@/lib/auth/workspace-auth";
import { newDate } from "@/lib/date-utils";
import { normalizeUserTimeZone } from "@/lib/habit-completion-date";
import { logger } from "@/lib/logger";
import { isFolderStyle } from "@/lib/needt3/folder-style";
import { isoToDay } from "@/lib/needt3/map";
import {
  boardMilestoneIds,
  planPageIdOf,
  whereWeAre,
} from "@/lib/needt3/roadmap-board";
import { borrowStageTasks } from "@/lib/needt3/roadmap-borrow";
import { pickNextTasks, sortLanes } from "@/lib/needt3/roadmap-lanes";
import {
  type BlockedBy,
  EMPTY_PREF,
  type RoadmapLane,
  type RoadmapPrefData,
  type RoadmapSource,
  type RoadmapStage,
  type StageInput,
  type StagePill,
  buildLane,
  buildStages,
  roadmapScope,
} from "@/lib/needt3/roadmap-stages";
import { pageToMarkdown } from "@/lib/pages/export-markdown";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "roadmap-service";

/** Pills drawn under one stage; the rest is counted, not listed. */
export const MAX_PILLS = 12;
/** Tasks read for the projects and goals sources. */
const TASK_READ_CAP = 5000;
const MAX_STAGES = 200;

export class RoadmapError extends Error {
  constructor(
    public readonly status: 400 | 404,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export interface RoadmapRequest {
  source: RoadmapSource;
  /** Required for source "project". */
  projectId?: string | null;
}

export interface RoadmapView {
  source: RoadmapSource;
  projectId: string | null;
  /** The project's name for source "project". */
  title: string | null;
  currentId: string | null;
  /** Source project, source goals: the stages. Source projects: empty (see lanes). */
  stages: RoadmapStage[];
  /** Source projects: one row per active project. Empty for the other sources. */
  lanes: RoadmapLane[];
  /** Source project, with a plan board: where the project is, one line. */
  whereWeAre: string | null;
  /** Source project: the plan page named by `plan-page:` in the project description. */
  planPageId: string | null;
}

export interface RoadmapSetInput extends RoadmapRequest {
  /** A stage id to pin as current; null unpins; undefined leaves it. */
  pin?: string | null;
  /** Stage id -> folder look 1..6; null resets that stage to "in turn". */
  styles?: Record<string, number | null>;
  /** Every stage id in the wanted order. */
  order?: string[];
}

const taskSelect = {
  id: true,
  title: true,
  status: true,
  projectId: true,
  goalId: true,
  isMilestone: true,
  roadmapOrder: true,
  createdAt: true,
  updatedAt: true,
  dueDate: true,
  completedAt: true,
  dependsOnId: true,
  dependsOn: {
    select: { id: true, title: true, status: true, trashedAt: true },
  },
} satisfies Prisma.TaskSelect;

type TaskRow = Prisma.TaskGetPayload<{ select: typeof taskSelect }>;

const isDone = (t: { status: string }) => t.status === "completed";

/** Waits on a task that is still open (not completed, not in Trash). */
const waitsOnOpen = (t: Pick<TaskRow, "dependsOn">) =>
  !!t.dependsOn && !isDone(t.dependsOn) && !t.dependsOn.trashedAt;

/** The open task a task waits on, with its title (for "waits on ..."). */
const blockerOf = (
  t: Pick<TaskRow, "dependsOn" | "dependsOnId">
): BlockedBy | null =>
  waitsOnOpen(t)
    ? {
        id: t.dependsOn?.id ?? t.dependsOnId ?? "",
        title: t.dependsOn?.title ?? "",
      }
    : null;

const pillOf = (t: Pick<TaskRow, "id" | "title" | "status">): StagePill => ({
  id: t.id,
  title: t.title,
  done: isDone(t),
});

/** Done, blocked and pills of a group of tasks (a project, or a goal). */
function groupInput(
  id: string,
  title: string,
  natural: number,
  tasks: readonly TaskRow[],
  opts: { achieved?: boolean }
): StageInput {
  const open = tasks.filter((t) => !isDone(t));
  const done = opts.achieved || (tasks.length > 0 && open.length === 0);
  const blocked = !done && open.length > 0 && open.every(waitsOnOpen);
  const sorted = [...open].sort(
    (a, b) =>
      (a.roadmapOrder ?? Number.POSITIVE_INFINITY) -
        (b.roadmapOrder ?? Number.POSITIVE_INFINITY) ||
      a.createdAt.getTime() - b.createdAt.getTime()
  );
  return {
    id,
    title,
    done,
    blocked,
    // A goal waits when every open task in it waits: name the first blocker.
    blockedBy: blocked ? (blockerOf(sorted[0]) ?? null) : null,
    pills: sorted.slice(0, MAX_PILLS).map(pillOf),
    natural,
  };
}

const baseTaskWhere = (
  workspace: WorkspaceAccess,
  userId: string
): Prisma.TaskWhereInput => ({
  ...workspaceDataScopeWhere(workspace, userId),
  kind: "TASK",
  trashedAt: null,
  isArchived: false,
});

/** A milestone task as a stage input (its pills are added by the caller). */
function milestoneInput(
  t: TaskRow,
  natural: number,
  pills: StagePill[],
  counts?: { done: number; total: number }
): StageInput {
  return {
    id: t.id,
    title: t.title,
    done: isDone(t),
    blocked: waitsOnOpen(t),
    blockedBy: blockerOf(t),
    after: t.dependsOnId,
    pills,
    counts,
    roadmapOrder: t.roadmapOrder,
    natural,
  };
}

/** The plan page of a project as Markdown, or null (no page, no access, an error). */
async function readPlanPage(
  userId: string,
  workspace: WorkspaceAccess,
  pageId: string
): Promise<string | null> {
  try {
    const page = await prisma.page.findFirst({
      where: {
        id: pageId,
        ...workspaceDataScopeWhere(workspace, userId),
        trashedAt: null,
      },
      select: {
        title: true,
        isPrivate: true,
        userId: true,
        blocks: { orderBy: { position: "asc" } },
      },
    });
    if (!page || (page.isPrivate && page.userId !== userId)) return null;
    return pageToMarkdown({
      title: page.title,
      blocks: page.blocks as unknown as Parameters<
        typeof pageToMarkdown
      >[0]["blocks"],
    });
  } catch (error) {
    logger.warn(
      "Roadmap could not read the plan page",
      { pageId, error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return null;
  }
}

/**
 * What the stages with nothing under them borrow: the project's open tasks due
 * in the same week as the stage's own task (read only, see `roadmap-borrow.ts`).
 */
async function borrowedPills(
  userId: string,
  rows: readonly TaskRow[],
  milestones: readonly TaskRow[],
  own: ReadonlyMap<string, readonly StagePill[]>
): Promise<Map<string, StagePill[]>> {
  // Only an open stage with nothing under it and a due date can borrow.
  const empty = milestones.filter(
    (t) => !isDone(t) && !own.get(t.id)?.length && t.dueDate
  );
  if (!empty.length) return new Map();
  const settings = await prisma.userSettings.findUnique({
    where: { userId },
    select: { timeZone: true },
  });
  const tz = normalizeUserTimeZone(settings?.timeZone);
  const day = (d: Date | null) => (d ? isoToDay(d.toISOString(), tz) : null);
  const today = day(newDate());
  if (!today) return new Map();
  // Stages hand out tasks in the order they are laid out: roadmapOrder, then age.
  const ordered = milestones
    .map((t, i) => ({ t, i }))
    .sort(
      (a, b) =>
        (a.t.roadmapOrder ?? Number.POSITIVE_INFINITY) -
          (b.t.roadmapOrder ?? Number.POSITIVE_INFINITY) || a.i - b.i
    )
    .map(({ t }) => t);
  return borrowStageTasks(
    ordered.map((t) => ({
      id: t.id,
      done: isDone(t),
      dueDate: day(t.dueDate),
      hasContent: !!own.get(t.id)?.length,
    })),
    rows.map((t) => ({
      id: t.id,
      title: t.title,
      done: isDone(t),
      isMilestone: t.isMilestone,
      dueDate: day(t.dueDate),
      dependsOnId: t.dependsOnId,
    })),
    today
  );
}

async function projectStages(
  userId: string,
  workspace: WorkspaceAccess,
  projectId: string
): Promise<{
  title: string;
  inputs: StageInput[];
  planPageId: string | null;
}> {
  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      ...workspaceDataScopeWhere(workspace, userId),
      trashedAt: null,
    },
    select: { id: true, name: true, description: true },
  });
  if (!project) {
    throw new RoadmapError(404, "project_not_found", "Project not found");
  }
  const rows = await prisma.task.findMany({
    where: { ...baseTaskWhere(workspace, userId), projectId },
    select: {
      ...taskSelect,
      parts: {
        orderBy: { position: "asc" },
        select: { id: true, title: true, done: true },
      },
      dependents: {
        where: { trashedAt: null, kind: "TASK" },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          title: true,
          status: true,
          projectId: true,
          isMilestone: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
    take: TASK_READ_CAP,
  });
  const milestones = rows.filter((t) => t.isMilestone).slice(0, MAX_STAGES);
  // The milestone's own steps, then the tasks that wait on it (another stage
  // that waits on it is the next stage, not a step of this one).
  const own = new Map(
    milestones.map((t) => [
      t.id,
      [
        ...t.parts.map((p) => ({ id: p.id, title: p.title, done: p.done })),
        ...t.dependents
          .filter((d) => d.projectId === projectId && !d.isMilestone)
          .map(pillOf),
      ] as StagePill[],
    ])
  );
  const borrowed = await borrowedPills(userId, rows, milestones, own);
  const inputs = milestones.map((t, i): StageInput => {
    const all = [...(own.get(t.id) ?? []), ...(borrowed.get(t.id) ?? [])];
    return milestoneInput(t, i, all.slice(0, MAX_PILLS), {
      done: all.filter((p) => p.done).length,
      total: all.length,
    });
  });
  return {
    title: project.name,
    inputs,
    planPageId: planPageIdOf(project.description),
  };
}

/**
 * "All projects": one lane per active project (its current stage, the next
 * one, done/total of its milestones). A project is read on its own, so
 * nothing numbers or blocks across projects.
 */
async function projectLanes(
  userId: string,
  workspace: WorkspaceAccess
): Promise<RoadmapLane[]> {
  const projects = await prisma.project.findMany({
    where: {
      ...workspaceDataScopeWhere(workspace, userId),
      trashedAt: null,
    },
    select: { id: true, name: true, status: true, updatedAt: true },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    take: MAX_STAGES,
  });
  if (!projects.length) return [];
  const tasks = await prisma.task.findMany({
    where: {
      ...baseTaskWhere(workspace, userId),
      projectId: { in: projects.map((p) => p.id) },
    },
    select: taskSelect,
    orderBy: { createdAt: "asc" },
    take: TASK_READ_CAP,
  });
  const prefRows = await prisma.userRoadmapPref.findMany({
    where: {
      userId,
      scope: { in: projects.map((p) => roadmapScope("project", p.id)) },
    },
    select: { scope: true, styles: true, pinnedId: true, order: true },
  });
  const prefs = new Map(prefRows.map((r) => [r.scope, parsePref(r)]));
  const now = newDate();
  const lanes = projects.map((p) => {
    const own = tasks.filter((t) => t.projectId === p.id);
    const open = own.filter((t) => !isDone(t));
    const touched = [p.updatedAt, ...own.map((t) => t.updatedAt)]
      .filter((d): d is Date => d instanceof Date)
      .sort((a, b) => b.getTime() - a.getTime())[0];
    const milestones = own.filter((t) => t.isMilestone).slice(0, MAX_STAGES);
    const built = buildStages(
      milestones.map((t, i) => milestoneInput(t, i, [])),
      prefs.get(roadmapScope("project", p.id)) ?? EMPTY_PREF
    );
    const current = milestones.find((t) => t.id === built.currentId);
    // The current stage began when the last stage closed; before any did, when it was made.
    const lastClosed = milestones
      .filter((t) => isDone(t) && t.completedAt)
      .map((t) => t.completedAt as Date)
      .sort((a, b) => b.getTime() - a.getTime())[0];
    return buildLane({
      projectId: p.id,
      name: p.name,
      stages: built.stages,
      currentId: built.currentId,
      openTasks: open.length,
      since: current ? (lastClosed ?? current.createdAt) : null,
      now,
      archived: p.status === "archived",
      allTasks: own.length,
      lastActivity: touched ?? null,
      nextTasks: pickNextTasks(open),
    });
  });
  return sortLanes(lanes);
}

async function goalsStages(
  userId: string,
  workspace: WorkspaceAccess
): Promise<StageInput[]> {
  const goals = await prisma.goal.findMany({
    where: {
      ...workspaceDataScopeWhere(workspace, userId),
      archivedAt: null,
      status: { in: ["active", "achieved"] },
    },
    select: { id: true, title: true, status: true },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    take: MAX_STAGES,
  });
  if (!goals.length) return [];
  const tasks = await prisma.task.findMany({
    where: {
      ...baseTaskWhere(workspace, userId),
      goalId: { in: goals.map((g) => g.id) },
    },
    select: taskSelect,
    orderBy: { createdAt: "asc" },
    take: TASK_READ_CAP,
  });
  return goals.map((g, i) => {
    const linked = tasks.filter((t) => t.goalId === g.id);
    const input = groupInput(g.id, g.title, i, linked, {
      achieved: g.status === "achieved",
    });
    // A goal lists every linked task as a pill, the open ones first.
    const ordered = [...linked].sort(
      (a, b) => Number(isDone(a)) - Number(isDone(b))
    );
    return { ...input, pills: ordered.slice(0, MAX_PILLS).map(pillOf) };
  });
}

/** The saved look of a roadmap, read defensively (it is a JSON column). */
export function parsePref(
  row: { styles: unknown; pinnedId: string | null; order: unknown } | null
): RoadmapPrefData {
  if (!row) return EMPTY_PREF;
  const styles: Record<string, number> = {};
  if (
    row.styles &&
    typeof row.styles === "object" &&
    !Array.isArray(row.styles)
  ) {
    for (const [id, v] of Object.entries(row.styles)) {
      if (isFolderStyle(v)) styles[id] = v;
    }
  }
  const order = Array.isArray(row.order)
    ? row.order.filter((v): v is string => typeof v === "string")
    : [];
  return { styles, pinnedId: row.pinnedId ?? null, order };
}

function checkRequest(req: RoadmapRequest): string | null {
  if (req.source === "project") {
    if (!req.projectId) {
      throw new RoadmapError(
        400,
        "project_required",
        "source project needs a projectId"
      );
    }
    return req.projectId;
  }
  return null;
}

/** The roadmap of one source for this person, stages computed fresh. */
export async function getRoadmap(
  userId: string,
  workspace: WorkspaceAccess,
  req: RoadmapRequest
): Promise<RoadmapView> {
  const projectId = checkRequest(req);
  if (req.source === "projects") {
    return {
      source: "projects",
      projectId: null,
      title: null,
      currentId: null,
      stages: [],
      lanes: await projectLanes(userId, workspace),
      whereWeAre: null,
      planPageId: null,
    };
  }
  let title: string | null = null;
  let planPageId: string | null = null;
  let inputs: StageInput[];
  if (req.source === "project" && projectId) {
    const read = await projectStages(userId, workspace, projectId);
    title = read.title;
    inputs = read.inputs;
    planPageId = read.planPageId;
  } else {
    inputs = await goalsStages(userId, workspace);
  }
  const scope = roadmapScope(req.source, projectId);
  const row = await prisma.userRoadmapPref.findUnique({
    where: { userId_scope: { userId, scope } },
    select: { styles: true, pinnedId: true, order: true },
  });
  const built = buildStages(inputs, parsePref(row));
  const markdown = planPageId
    ? await readPlanPage(userId, workspace, planPageId)
    : null;
  return {
    source: req.source,
    projectId,
    title,
    currentId: built.currentId,
    stages: built.stages,
    lanes: [],
    whereWeAre: whereWeAre(markdown),
    planPageId,
  };
}

/**
 * Pin the current stage, set a stage's folder look, or reorder. Ids that are
 * not stages of this roadmap are refused (nothing is saved); ids of stages
 * that have gone are dropped from what is stored. Returns the new roadmap.
 */
export async function setRoadmap(
  userId: string,
  workspace: WorkspaceAccess,
  input: RoadmapSetInput
): Promise<RoadmapView> {
  if (input.source === "projects") {
    throw new RoadmapError(
      400,
      "lanes_read_only",
      "All projects lists one row per project; open a project to pin, reorder or restyle its stages"
    );
  }
  const before = await getRoadmap(userId, workspace, input);
  const ids = new Set(before.stages.map((s) => s.id));
  const unknown = (list: readonly string[]) =>
    list.filter((id) => !ids.has(id));

  if (input.pin) {
    const bad = unknown([input.pin]);
    if (bad.length) {
      throw new RoadmapError(400, "unknown_stage", `Not a stage: ${bad[0]}`);
    }
    const target = before.stages.find((s) => s.id === input.pin);
    if (target?.status === "done") {
      throw new RoadmapError(
        400,
        "stage_done",
        "A finished stage cannot be the current one"
      );
    }
  }
  if (input.styles) {
    const bad = unknown(Object.keys(input.styles));
    if (bad.length) {
      throw new RoadmapError(400, "unknown_stage", `Not a stage: ${bad[0]}`);
    }
    for (const [id, v] of Object.entries(input.styles)) {
      if (v !== null && !isFolderStyle(v)) {
        throw new RoadmapError(
          400,
          "bad_style",
          `Style of ${id} must be 1 to 6 or null`
        );
      }
    }
  }
  if (input.order) {
    const bad = unknown(input.order);
    if (bad.length) {
      throw new RoadmapError(400, "unknown_stage", `Not a stage: ${bad[0]}`);
    }
    if (new Set(input.order).size !== input.order.length) {
      throw new RoadmapError(400, "duplicate_stage", "A stage is listed twice");
    }
  }

  const scope = roadmapScope(input.source, before.projectId);
  const existing = await prisma.userRoadmapPref.findUnique({
    where: { userId_scope: { userId, scope } },
    select: { styles: true, pinnedId: true, order: true },
  });
  const pref = parsePref(existing);

  const styles: Record<string, number> = {};
  for (const [id, v] of Object.entries(pref.styles)) {
    if (ids.has(id)) styles[id] = v;
  }
  for (const [id, v] of Object.entries(input.styles ?? {})) {
    if (v === null) delete styles[id];
    else styles[id] = v;
  }
  const pinnedId =
    input.pin === undefined
      ? pref.pinnedId && ids.has(pref.pinnedId)
        ? pref.pinnedId
        : null
      : input.pin;
  const order = (input.order ?? [...pref.order]).filter((id) => ids.has(id));

  await prisma.userRoadmapPref.upsert({
    where: { userId_scope: { userId, scope } },
    create: { userId, scope, styles, pinnedId, order },
    update: { styles, pinnedId, order },
  });
  logger.info(
    "Roadmap look saved",
    { userId, scope, pinned: pinnedId, reordered: !!input.order },
    LOG_SOURCE
  );
  return getRoadmap(userId, workspace, input);
}

export interface MakeStagesInput {
  projectId: string;
  /**
   * Tasks of the project to make stages, in this order. Left out: the plan
   * board's milestone tasks (the project's chained tasks, in chain order).
   */
  taskIds?: string[];
}

export interface MakeStagesResult {
  /** Tasks newly made stages (those already stages are left as they are). */
  marked: number;
  from: "board" | "picked";
  roadmap: RoadmapView;
}

/**
 * Make many tasks stages in one write: `isMilestone` on, `roadmapOrder`
 * after the project's existing ordered stages, in the order given (or the
 * board's chain order). All or nothing.
 */
export async function makeStages(
  userId: string,
  workspace: WorkspaceAccess,
  input: MakeStagesInput
): Promise<MakeStagesResult> {
  const project = await prisma.project.findFirst({
    where: {
      id: input.projectId,
      ...workspaceDataScopeWhere(workspace, userId),
      trashedAt: null,
    },
    select: { id: true, description: true },
  });
  if (!project) {
    throw new RoadmapError(404, "project_not_found", "Project not found");
  }
  const rows = await prisma.task.findMany({
    where: { ...baseTaskWhere(workspace, userId), projectId: project.id },
    select: {
      id: true,
      isMilestone: true,
      roadmapOrder: true,
      dependsOnId: true,
    },
    orderBy: { createdAt: "asc" },
    take: TASK_READ_CAP,
  });
  const byId = new Map(rows.map((t) => [t.id, t]));

  let ordered: string[];
  let from: "board" | "picked";
  if (input.taskIds) {
    ordered = [...new Set(input.taskIds)];
    if (ordered.some((id) => !byId.has(id))) {
      throw new RoadmapError(
        400,
        "not_project_tasks",
        "Every task must be an open task of this project"
      );
    }
    from = "picked";
  } else {
    if (!planPageIdOf(project.description)) {
      throw new RoadmapError(
        400,
        "no_board",
        "This project has no plan board; pick its tasks instead"
      );
    }
    ordered = boardMilestoneIds(
      rows.map((t, i) => ({
        id: t.id,
        dependsOnId: t.dependsOnId,
        natural: i,
      }))
    );
    if (!ordered.length) {
      throw new RoadmapError(
        400,
        "no_chain",
        "No chained tasks found on this board; pick its tasks instead"
      );
    }
    from = "board";
  }

  const fresh = ordered.filter((id) => !byId.get(id)?.isMilestone);
  if (fresh.length) {
    const base =
      Math.max(
        -1,
        ...rows
          .filter((t) => t.isMilestone && t.roadmapOrder != null)
          .map((t) => t.roadmapOrder as number)
      ) + 1;
    await prisma.$transaction(
      fresh.map((id, i) =>
        prisma.task.update({
          where: { id },
          data: { isMilestone: true, roadmapOrder: base + i },
        })
      )
    );
  }
  logger.info(
    "Roadmap stages made",
    { userId, projectId: project.id, from, marked: fresh.length },
    LOG_SOURCE
  );
  return {
    marked: fresh.length,
    from,
    roadmap: await getRoadmap(userId, workspace, {
      source: "project",
      projectId: project.id,
    }),
  };
}
