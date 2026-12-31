import type { Prisma } from "@prisma/client";

import {
  type WorkspaceAccess,
  workspaceDataScopeWhere,
} from "@/lib/auth/workspace-auth";
import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { isFolderStyle } from "@/lib/needt3/folder-style";
import {
  boardMilestoneIds,
  planPageIdOf,
  whereWeAre,
} from "@/lib/needt3/roadmap-board";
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

import { TaskStatus } from "@/types/task";

const LOG_SOURCE = "roadmap-service";

/** Pills drawn under one stage; the rest is counted, not listed. */
export const MAX_PILLS = 12;
/** Tasks read for the projects and goals sources. */
const TASK_READ_CAP = 5000;
const MAX_STAGES = 200;

export class RoadmapError extends Error {
  constructor(
    public readonly status: 400 | 404 | 409,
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
  roadmapStageId: true,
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

const pillOf = (
  t: Pick<TaskRow, "id" | "title" | "status">,
  via?: StagePill["via"]
): StagePill => ({
  id: t.id,
  title: t.title,
  done: isDone(t),
  ...(via ? { via } : {}),
});

/**
 * The pills of one stage: its own steps, then the tasks linked to it by
 * `roadmapStageId`, then the tasks that wait on it by `dependsOnId`. A task
 * that is both linked and waiting is one pill (the link wins); the stage's
 * own task never appears under itself.
 */
export function stagePills(
  stage: { id: string },
  parts: readonly { id: string; title: string; done: boolean }[],
  linked: readonly Pick<TaskRow, "id" | "title" | "status">[],
  waiting: readonly Pick<TaskRow, "id" | "title" | "status">[]
): StagePill[] {
  const seen = new Set<string>([stage.id]);
  const out: StagePill[] = [];
  for (const p of parts) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push({ id: p.id, title: p.title, done: p.done, via: "part" });
  }
  for (const t of linked) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    out.push({ ...pillOf(t, "linked"), roadmapStageId: stage.id });
  }
  for (const t of waiting) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(pillOf(t, "waits"));
  }
  return out;
}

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
    pills: sorted.slice(0, MAX_PILLS).map((t) => pillOf(t)),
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
          roadmapStageId: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
    take: TASK_READ_CAP,
  });
  const stageIds = new Set(rows.filter((t) => t.isMilestone).map((t) => t.id));
  // Tasks linked to a stage. Only a link to a milestone of this same project
  // counts (rows are this project's tasks), and a stage is never a step.
  const linkedTo = new Map<string, TaskRow[]>();
  for (const t of rows) {
    if (t.isMilestone || !t.roadmapStageId) continue;
    if (!stageIds.has(t.roadmapStageId)) continue;
    const list = linkedTo.get(t.roadmapStageId) ?? [];
    list.push(t);
    linkedTo.set(t.roadmapStageId, list);
  }
  const inputs = rows
    .filter((t) => t.isMilestone)
    .slice(0, MAX_STAGES)
    .map((t, i): StageInput => {
      // The milestone's own steps, the tasks linked to it, then the tasks that
      // wait on it (another stage that waits on it is the next stage, not a
      // step of this one).
      const all = stagePills(
        t,
        t.parts,
        linkedTo.get(t.id) ?? [],
        // An explicit link wins: a task linked to another stage of this
        // project shows there only, even if it waits on this one.
        t.dependents.filter(
          (d) =>
            d.projectId === projectId &&
            !d.isMilestone &&
            !(
              d.roadmapStageId &&
              d.roadmapStageId !== t.id &&
              stageIds.has(d.roadmapStageId)
            )
        )
      );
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
    return {
      ...input,
      pills: ordered.slice(0, MAX_PILLS).map((t) => pillOf(t)),
    };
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

export interface StageGroupInput {
  /** The new stage's title. */
  title: string;
  /** Open tasks of the project that become steps of the new stage. */
  taskIds: string[];
}

/** Another save got there first: nothing was written. */
const changedUnderUs = () =>
  new RoadmapError(
    409,
    "changed",
    "The roadmap changed while you were working. Nothing was saved."
  );

export interface MakeStagesInput {
  projectId: string;
  /**
   * Tasks of the project to make stages, in this order. Left out: the plan
   * board's milestone tasks (the project's chained tasks, in chain order).
   */
  taskIds?: string[];
  /**
   * Instead: new stages, each with the tasks that become its steps
   * (`roadmapStageId`). Exclusive with `taskIds`. Empty groups are skipped.
   */
  groups?: StageGroupInput[];
}

export interface MakeStagesResult {
  /** Tasks newly made stages (those already stages are left as they are). */
  marked: number;
  /** Groups: stages created. */
  created?: number;
  /** Groups: tasks linked to the new stages. */
  linked?: number;
  from: "board" | "picked" | "groups";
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

  if (input.groups) {
    if (input.taskIds) {
      throw new RoadmapError(
        400,
        "groups_or_tasks",
        "Send groups or taskIds, not both"
      );
    }
    return makeGroupedStages(userId, workspace, project.id, input.groups, rows);
  }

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
    // A stage is never a step: a task that becomes one leaves the stage it was
    // linked to. Each write is guarded on what the task still is, inside the
    // transaction, so two overlapping saves cannot both claim it.
    await prisma.$transaction(async (tx) => {
      for (const [i, id] of fresh.entries()) {
        const done = await tx.task.updateMany({
          where: {
            id,
            projectId: project.id,
            isMilestone: false,
            trashedAt: null,
            isArchived: false,
          },
          data: {
            isMilestone: true,
            roadmapOrder: base + i,
            roadmapStageId: null,
          },
        });
        if (done.count !== 1) throw changedUnderUs();
      }
    });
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

/**
 * New stages from groups of tasks: one milestone task per non-empty group and
 * `roadmapStageId` on each task of it, in one transaction (all or nothing).
 * A task may be in one group only, must be an open task of the project, must
 * not be a stage and must not already be a step of one.
 */
async function makeGroupedStages(
  userId: string,
  workspace: WorkspaceAccess,
  projectId: string,
  groups: readonly StageGroupInput[],
  rows: readonly {
    id: string;
    isMilestone: boolean;
    roadmapOrder: number | null;
  }[]
): Promise<MakeStagesResult> {
  const filled = groups
    .map((g) => ({ title: g.title.trim(), taskIds: [...new Set(g.taskIds)] }))
    .filter((g) => g.taskIds.length > 0);
  const all = filled.flatMap((g) => g.taskIds);
  if (new Set(all).size !== all.length) {
    throw new RoadmapError(400, "task_twice", "A task is in two groups");
  }
  if (filled.some((g) => !g.title || g.title.length > 160)) {
    throw new RoadmapError(
      400,
      "bad_title",
      "Every group needs a title of 1 to 160 characters"
    );
  }
  const tasks = await prisma.task.findMany({
    where: {
      ...baseTaskWhere(workspace, userId),
      projectId,
      id: { in: all },
    },
    select: { id: true, status: true, isMilestone: true, roadmapStageId: true },
  });
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const liveStages = new Set(
    rows.filter((t) => t.isMilestone).map((t) => t.id)
  );
  for (const id of all) {
    const t = byId.get(id);
    if (!t || isDone(t)) {
      throw new RoadmapError(
        400,
        "not_project_tasks",
        "Every task must be an open task of this project"
      );
    }
    if (t.isMilestone) {
      throw new RoadmapError(
        400,
        "task_is_stage",
        "A stage cannot be a step of a new stage"
      );
    }
    // A link to a stage that is gone, trashed, archived or in another project
    // is no link: the Roadmap never shows it, so it must not block either.
    if (t.roadmapStageId && liveStages.has(t.roadmapStageId)) {
      throw new RoadmapError(
        400,
        "task_linked",
        "A task is already a step of a stage; take it out first"
      );
    }
  }
  const base =
    Math.max(
      -1,
      ...rows
        .filter((t) => t.isMilestone && t.roadmapOrder != null)
        .map((t) => t.roadmapOrder as number)
    ) + 1;
  await prisma.$transaction(async (tx) => {
    for (const [i, g] of filled.entries()) {
      const stage = await tx.task.create({
        data: {
          title: g.title,
          userId,
          workspaceId: workspace.workspaceId,
          assigneeId: userId,
          projectId,
          status: TaskStatus.TODO,
          priority: "none",
          isMilestone: true,
          roadmapOrder: base + i,
          isAutoScheduled: false,
          autoScheduled: false,
        },
        select: { id: true },
      });
      // Guarded inside the transaction on what the tasks are now: still open
      // tasks of this project, not stages, and with no live link. A count that
      // differs means another save got there first: roll the stage back too.
      const linked = await tx.task.updateMany({
        where: {
          id: { in: g.taskIds },
          projectId,
          isMilestone: false,
          trashedAt: null,
          isArchived: false,
          status: { not: TaskStatus.COMPLETED },
          OR: [
            { roadmapStageId: null },
            {
              roadmapStage: {
                OR: [
                  { isMilestone: false },
                  { trashedAt: { not: null } },
                  { isArchived: true },
                  { projectId: { not: projectId } },
                ],
              },
            },
          ],
        },
        data: { roadmapStageId: stage.id },
      });
      if (linked.count !== g.taskIds.length) throw changedUnderUs();
    }
  });
  logger.info(
    "Roadmap stages made from groups",
    { userId, projectId, created: filled.length, linked: all.length },
    LOG_SOURCE
  );
  return {
    marked: 0,
    created: filled.length,
    linked: all.length,
    from: "groups",
    roadmap: await getRoadmap(userId, workspace, {
      source: "project",
      projectId,
    }),
  };
}
