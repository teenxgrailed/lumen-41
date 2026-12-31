import {
  type WorkspaceAccess,
  workspaceDataScopeWhere,
} from "@/lib/auth/workspace-auth";
import { prisma } from "@/lib/prisma";

/**
 * A task can be a step of a stage: `Task.roadmapStageId` names a milestone task
 * of the same project. It is presentation only (the Roadmap shows the task as a
 * pill under that stage); scheduling and `dependsOnId` never read it.
 *
 * Every write that can set it goes through `planStageLink`:
 *   - the stage must be a live milestone of the task's project, in the same
 *     workspace, and not itself a step of another stage (no chains);
 *   - a stage cannot be a step, so a milestone cannot take a stage;
 *   - the link is cleared when the task leaves the project, when it becomes a
 *     stage, and (for a stage) when it stops being one or leaves the project,
 *     in which case its own steps are freed too.
 */

export interface StageLinkState {
  projectId: string | null;
  isMilestone: boolean;
  roadmapStageId: string | null;
}

export interface StageLinkPatch {
  projectId?: string | null;
  isMilestone?: boolean;
  /** undefined = leave; null = take the task out of its stage. */
  roadmapStageId?: string | null;
}

export interface StageLinkPlan {
  /** What to write to `roadmapStageId`; undefined = write nothing. */
  setStage: string | null | undefined;
  /** The task is a stage that goes away or leaves: free the steps that sit under it. */
  freeSteps: boolean;
  /** A stage id that the caller must still check against the database. */
  checkStage: string | null;
  refusal: string | null;
}

/** The pure part: what a patch means for the link, with no database. */
export function stageLinkPlan(
  before: StageLinkState,
  patch: StageLinkPatch
): StageLinkPlan {
  const projectId =
    patch.projectId !== undefined ? patch.projectId : before.projectId;
  const isMilestone = patch.isMilestone ?? before.isMilestone;
  const moved = projectId !== before.projectId;
  const requested = patch.roadmapStageId;
  const freeSteps = before.isMilestone && (!isMilestone || moved);

  if (typeof requested === "string") {
    if (isMilestone) {
      return {
        setStage: undefined,
        freeSteps,
        checkStage: null,
        refusal: "A stage cannot sit under another stage",
      };
    }
    if (!projectId) {
      return {
        setStage: undefined,
        freeSteps,
        checkStage: null,
        refusal: "A task needs a project before it can join a stage",
      };
    }
    // Unchanged: a client echoing the task back sends the link it has.
    if (requested === before.roadmapStageId && !moved) {
      return {
        setStage: undefined,
        freeSteps,
        checkStage: null,
        refusal: null,
      };
    }
    return {
      setStage: requested,
      freeSteps,
      checkStage: requested,
      refusal: null,
    };
  }
  if (requested === null) {
    return {
      setStage: before.roadmapStageId ? null : undefined,
      freeSteps,
      checkStage: null,
      refusal: null,
    };
  }
  // Not named: the link follows what happened to the task.
  const clears = before.roadmapStageId !== null && (moved || isMilestone);
  return {
    setStage: clears ? null : undefined,
    freeSteps,
    checkStage: null,
    refusal: null,
  };
}

/**
 * Is this id a stage the task may join? A live milestone of the same project and
 * workspace, not itself a step of another stage, and not the task itself.
 */
export async function stageRefusal(args: {
  userId: string;
  workspace: WorkspaceAccess | undefined;
  stageId: string;
  projectId: string;
  taskId?: string | null;
}): Promise<string | null> {
  if (args.taskId && args.taskId === args.stageId) {
    return "A task cannot be a step of itself";
  }
  const stage = await prisma.task.findFirst({
    where: {
      id: args.stageId,
      ...workspaceDataScopeWhere(args.workspace, args.userId),
      kind: "TASK",
      trashedAt: null,
      isArchived: false,
    },
    select: { isMilestone: true, projectId: true, roadmapStageId: true },
  });
  if (!stage) return "Stage not found";
  if (!stage.isMilestone) return "That task is not a stage of the roadmap";
  if (stage.projectId !== args.projectId) {
    return "The stage belongs to another project";
  }
  if (stage.roadmapStageId) return "A stage cannot sit under another stage";
  return null;
}

export type StageLinkResult =
  | { ok: true; plan: StageLinkPlan }
  | { ok: false; error: string };

/** The plan for a write, with the database checks done. */
export async function checkStageLink(args: {
  userId: string;
  workspace: WorkspaceAccess | undefined;
  taskId?: string | null;
  before: StageLinkState;
  patch: StageLinkPatch;
}): Promise<StageLinkResult> {
  const plan = stageLinkPlan(args.before, args.patch);
  if (plan.refusal) return { ok: false, error: plan.refusal };
  if (plan.checkStage) {
    const projectId =
      args.patch.projectId !== undefined
        ? args.patch.projectId
        : args.before.projectId;
    const refusal = await stageRefusal({
      userId: args.userId,
      workspace: args.workspace,
      stageId: plan.checkStage,
      projectId: projectId as string,
      taskId: args.taskId,
    });
    if (refusal) return { ok: false, error: refusal };
  }
  // A task that already has steps cannot become a step of another stage.
  if (
    plan.setStage &&
    args.taskId &&
    (await prisma.task.count({ where: { roadmapStageId: args.taskId } })) > 0
  ) {
    return { ok: false, error: "A stage cannot sit under another stage" };
  }
  return { ok: true, plan };
}

/** Free every step that sits under this stage (it was un-marked or moved away). */
export async function freeStageSteps(stageId: string): Promise<void> {
  await prisma.task.updateMany({
    where: { roadmapStageId: stageId },
    data: { roadmapStageId: null },
  });
}
