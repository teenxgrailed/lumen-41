import { runOp } from "@/services/ops/registry";
import { planScheduleForUser } from "@/services/scheduling/TaskSchedulingService";
import { movesOf } from "@/services/scheduling/planned-moves";

import { resolveWorkspaceAccess } from "@/lib/auth/workspace-auth";
import { newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";
import { EDITING_MS } from "@/lib/queue/intervals";
import { publishRealtimeEvent } from "@/lib/realtime/publish";
import { repushDirtyBlocks } from "@/lib/task-block-push";

/** After a person undoes one of these runs, none for this long. */
const UNDONE_PAUSE_MS = 24 * 60 * 60 * 1_000;

/** The person's runs that started by themselves. */
export const automaticRuns = (userId: string) => ({
  userId,
  op: "schedule.auto",
  input: { path: ["automatic"], equals: true },
});

export const movedLine = (moved: number) =>
  `Needt moved ${moved} ${moved === 1 ? "task" : "tasks"}`;

export type AutoPlanOutcome =
  | { ran: false; reason: "undone" | "editing" | "nothing-to-move" }
  | { ran: true; moved: number; actionId: string | null };

/**
 * One scheduled replan. It runs as the same operation as Plan my day, so it
 * has the same Undo. Nothing is written when no task would move; an Undo is
 * respected, because the next hour must not put back what the person took
 * back; and while a task is being edited the run is left to the next hour.
 */
export async function runAutoPlan(
  userId: string,
  /** Tasks the person just changed: placed too, but not "moved by Needt". */
  edited: string[] = []
): Promise<AutoPlanOutcome> {
  const last = await prisma.agentAction.findFirst({
    where: automaticRuns(userId),
    orderBy: { createdAt: "desc" },
    select: { undoneAt: true },
  });
  if (
    last?.undoneAt &&
    newDate().getTime() - last.undoneAt.getTime() < UNDONE_PAUSE_MS
  ) {
    return { ran: false, reason: "undone" };
  }

  // idea-exempt: any edit at all means the person is at their tasks.
  const editing = await prisma.task.findFirst({
    where: {
      OR: [{ userId }, { assigneeId: userId }],
      updatedAt: { gt: newDate(newDate().getTime() - EDITING_MS) },
    },
    select: { id: true },
  });
  if (editing) return { ran: false, reason: "editing" };

  // The personal workspace only, in this version.
  const workspace = await resolveWorkspaceAccess({ userId });
  // Nobody asked for this run: places that still hold stay.
  const plan = await planScheduleForUser(userId, {
    keepPlaced: true,
    workspaceId:
      workspace.dataScope.mode === "workspace"
        ? workspace.workspaceId
        : undefined,
  });
  const moves = await movesOf(plan);
  // After an edit an end alone counts: a longer task keeps its start.
  const stays = (move: (typeof moves)[number]) =>
    move.before?.getTime() === move.after?.getTime() &&
    (!edited.length ||
      move.beforeEnd?.getTime() === (move.afterEnd ?? null)?.getTime());
  if (moves.every(stays)) {
    return { ran: false, reason: "nothing-to-move" };
  }

  const run = await runOp<{
    changes: {
      taskId: string;
      fromStart: string | null;
      toStart: string | null;
    }[];
  }>(
    "schedule.auto",
    { automatic: true, ...(edited.length ? { edited } : {}) },
    { userId, workspace, actor: "agent", runId: null }
  );
  await repushDirtyBlocks(userId);

  const moved = run.result.changes.filter(
    (change) =>
      change.fromStart !== change.toStart && !edited.includes(change.taskId)
  ).length;
  if (moved > 0 && run.actionId && run.undoable) {
    // An open app says so at once; a closed one asks when it opens.
    await publishRealtimeEvent(userId, "auto-planned", {
      actionId: run.actionId,
      message: movedLine(moved),
    });
  }
  return { ran: true, moved, actionId: run.actionId };
}
