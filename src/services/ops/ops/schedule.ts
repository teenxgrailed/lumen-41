import {
  type ScheduleSnapshot,
  captureSnapshot,
  restoreSnapshot,
} from "@/services/ai/reschedule-preview";
import { scheduleAllTasksForUser } from "@/services/scheduling/TaskSchedulingService";
import { NOT_IN_SOMEDAY } from "@/services/scheduling/candidates";
import { z } from "zod";

import { recordActivation } from "@/lib/activation-events";
import { formatInTimeZone, newDate } from "@/lib/date-utils";
import { activeProjectTaskWhere } from "@/lib/projects/archive";
import { schedulePushTaskBlock } from "@/lib/task-block-push";
import { openTaskWhere } from "@/lib/tasks/open-task";

import {
  dayKeySchema,
  iso,
  nextDayKey,
  publishTasksUpdated,
  startOfZonedDay,
  userTimeZone,
} from "../helpers";
import { planMarks } from "../plan-mark";
import { defineOp } from "../types";
import type { OpContext, TouchedRow } from "../types";

const snapshotSchema = z
  .object({
    tasks: z.array(
      z
        .object({
          id: z.string(),
          title: z.string(),
          scheduledStart: z.string().nullable(),
          scheduledEnd: z.string().nullable(),
          scheduleScore: z.number().nullable(),
          lastScheduled: z.string().nullable(),
          isAutoScheduled: z.boolean(),
          autoScheduled: z.boolean(),
          updatedAt: z.string(),
        })
        .strict()
    ),
    blocks: z.array(
      z
        .object({
          taskId: z.string(),
          start: z.string(),
          end: z.string(),
          chunkIndex: z.number().int(),
          chunkCount: z.number().int(),
          isFrozen: z.boolean(),
        })
        .strict()
    ),
  })
  .strict();

/** Per-task fingerprint of everything the scheduler may change. */
function fingerprints(snapshot: ScheduleSnapshot) {
  const blocksByTask = new Map<string, ScheduleSnapshot["blocks"]>();
  for (const block of snapshot.blocks) {
    const list = blocksByTask.get(block.taskId) ?? [];
    list.push(block);
    blocksByTask.set(block.taskId, list);
  }
  return new Map(
    snapshot.tasks.map((task) => {
      const fields = { ...task, updatedAt: undefined };
      return [
        task.id,
        JSON.stringify({ fields, blocks: blocksByTask.get(task.id) ?? [] }),
      ];
    })
  );
}

/** Restricts a snapshot to the given task ids. */
function only(snapshot: ScheduleSnapshot, ids: Set<string>): ScheduleSnapshot {
  return {
    tasks: snapshot.tasks.filter((task) => ids.has(task.id)),
    blocks: snapshot.blocks.filter((block) => ids.has(block.taskId)),
  };
}

async function blockVersions(
  ctx: OpContext,
  taskIds: string[]
): Promise<TouchedRow[]> {
  if (!taskIds.length) return [];
  const blocks = await ctx.tx.scheduledBlock.findMany({
    where: { taskId: { in: taskIds } },
    select: { id: true, updatedAt: true, taskId: true },
    orderBy: { id: "asc" },
  });
  // The scheduler recreates blocks, so there is no earlier version to keep.
  return blocks.map((block) => ({
    model: "scheduledBlock",
    id: block.id,
    updatedAt: block.updatedAt.toISOString(),
    beforeUpdatedAt: null,
    blockOf: block.taskId,
  }));
}

/** How many tasks nobody planned one press of the button takes on. */
export const TAKE_DUE_LIMIT = 10;

/**
 * The person's own tasks for today or an earlier day that have no time because
 * planning is off for them. Today's come first, then the latest days. Left
 * alone: what is pinned, in Someday, kept off the calendar, a stage of a
 * roadmap, or owned by another app.
 */
async function dueWithoutPlanning(ctx: OpContext) {
  const timeZone = await userTimeZone(ctx.tx, ctx.userId);
  const today = formatInTimeZone(newDate(), timeZone, "yyyy-MM-dd");
  const where = {
    ...ctx.scope,
    ...openTaskWhere(),
    ...NOT_IN_SOMEDAY,
    AND: [activeProjectTaskWhere],
    assigneeId: ctx.userId,
    status: "todo",
    isArchived: false,
    trashedAt: null,
    isAutoScheduled: false,
    autoScheduled: false,
    scheduleLocked: false,
    noSlot: false,
    isMilestone: false,
    externalTaskId: null,
    scheduledStart: null,
    dueDate: { lt: startOfZonedDay(nextDayKey(today), timeZone) },
  };
  const [tasks, total] = await Promise.all([
    ctx.tx.task.findMany({
      where,
      select: { id: true },
      orderBy: [{ dueDate: "desc" }, { createdAt: "asc" }],
      take: TAKE_DUE_LIMIT,
    }),
    ctx.tx.task.count({ where }),
  ]);
  return { ids: tasks.map((task) => task.id), left: total - tasks.length };
}

export const scheduleAuto = defineOp({
  name: "schedule.auto",
  description:
    "Run the auto-scheduler over the workspace's open tasks. Undo puts every task it moved back where it was. Placement changes made by anything else while it runs are attributed to this run.",
  risk: "reversible",
  transactional: false,
  input: z
    .object({
      automatic: z
        .boolean()
        .optional()
        .describe("Set only by the scheduled replan, not by a person."),
      edited: z
        .array(z.string())
        .max(500)
        .optional()
        .describe("With automatic: the tasks whose edit asked for the run."),
      takeDue: z
        .boolean()
        .optional()
        .describe(
          "Also turn planning on for the person's own tasks due today or earlier that have no time, at most 10. Only when the person pressed Plan my day."
        ),
    })
    .strict(),
  async run(ctx, input) {
    //todo: hold a per-user advisory lock around capture -> schedule ->
    // capture so a concurrent edit is not folded into this run's diff.
    const before = await captureSnapshot(ctx.userId, ctx.workspace);
    // After the snapshot, so that Undo turns planning off again as well.
    const due = input.takeDue
      ? await dueWithoutPlanning(ctx)
      : { ids: [], left: 0 };
    const plan = (ids: string[], isAutoScheduled: boolean) =>
      ids.length
        ? ctx.tx.task.updateMany({
            where: { id: { in: ids }, ...ctx.scope },
            data: { isAutoScheduled },
          })
        : undefined;
    await plan(due.ids, true);
    try {
      await scheduleAllTasksForUser(ctx.userId, {
        // The scheduled replan: nobody asked, so places that hold stay.
        keepPlaced: input.automatic,
        workspaceId:
          ctx.workspace.dataScope.mode === "workspace"
            ? ctx.workspaceId
            : undefined,
      });
    } catch (error) {
      // No run, no record to undo: leave the tasks as they were.
      await plan(due.ids, false);
      throw error;
    }
    const after = await captureSnapshot(ctx.userId, ctx.workspace);

    const beforePrints = fingerprints(before);
    const afterPrints = fingerprints(after);
    const changed = new Set(
      after.tasks
        .filter(
          (task) => beforePrints.get(task.id) !== afterPrints.get(task.id)
        )
        .map((task) => task.id)
    );
    const beforeVersions = new Map(
      before.tasks.map((task) => [task.id, task.updatedAt])
    );
    // The scheduler bumps every unlocked task it clears, so its own block
    // changes always move Task.updatedAt. Block rows are versioned too, so a
    // later block-only edit by someone else still counts as a conflict.
    const marks = await planMarks(
      ctx.tx,
      new Map(
        after.tasks
          .filter((task) => changed.has(task.id))
          .map((task) => [task.id, task.updatedAt])
      )
    );
    const touchedRows: TouchedRow[] = [
      ...after.tasks
        .filter((task) => changed.has(task.id))
        .map((task) => ({
          model: "task" as const,
          id: task.id,
          updatedAt: task.updatedAt,
          beforeUpdatedAt: beforeVersions.get(task.id) ?? null,
          planMark: marks.get(task.id),
        })),
      ...(await blockVersions(ctx, [...changed])),
    ];
    const previous = only(before, changed);

    return {
      result: {
        changedTaskIds: [...changed],
        takenTaskIds: due.ids,
        leftWithoutPlanning: due.left,
        changes: after.tasks
          .filter((task) => changed.has(task.id))
          .map((task) => {
            const was = previous.tasks.find((row) => row.id === task.id);
            return {
              taskId: task.id,
              title: task.title,
              fromStart: was?.scheduledStart ?? null,
              toStart: task.scheduledStart,
              fromEnd: was?.scheduledEnd ?? null,
              toEnd: task.scheduledEnd,
            };
          }),
      },
      // The inverse already carries the full snapshot; keep `before` small.
      before: {
        tasks: previous.tasks.map((task) => ({
          id: task.id,
          scheduledStart: task.scheduledStart,
          scheduledEnd: task.scheduledEnd,
        })),
      },
      inverse: changed.size
        ? { op: "schedule.restore", input: { snapshot: previous } }
        : null,
      touched: touchedRows,
      afterCommit: [
        publishTasksUpdated(ctx.userId),
        /* A schedule applied with no preview: its own event, never
           replan_shown or keep_applied. Only when something moved. */
        () => {
          // A run that started by itself is nobody using the product.
          if (changed.size > 0 && !input.automatic) {
            recordActivation("plan_applied", ctx.userId, {
              source: ctx.actor,
            });
          }
        },
      ],
    };
  },
});

/** Inverse-only: writes a schedule snapshot (task placement and blocks) back. */
export const scheduleRestore = defineOp({
  name: "schedule.restore",
  description: "Write a stored schedule snapshot back. Used only by undo.",
  risk: "reversible",
  internal: true,
  input: z.object({ snapshot: snapshotSchema }).strict(),
  async run(ctx, input) {
    const ids = new Set(input.snapshot.tasks.map((task) => task.id));
    const current = only(
      await captureSnapshot(ctx.userId, ctx.workspace, ctx.tx),
      ids
    );
    const currentVersions = new Map(
      current.tasks.map((task) => [task.id, task.updatedAt])
    );
    const { movedEventIds } = await restoreSnapshot(
      ctx.userId,
      ctx.workspace,
      input.snapshot,
      ctx.tx
    );
    const rows = await ctx.tx.task.findMany({
      where: { id: { in: [...ids] }, ...ctx.scope },
      select: { id: true, updatedAt: true },
    });
    return {
      result: { restoredTaskIds: rows.map((row) => row.id) },
      before: { taskIds: [...ids] },
      inverse: { op: "schedule.restore", input: { snapshot: current } },
      touched: [
        ...rows.map((row) => ({
          model: "task" as const,
          id: row.id,
          updatedAt: row.updatedAt.toISOString(),
          beforeUpdatedAt: currentVersions.get(row.id) ?? null,
        })),
        ...(await blockVersions(
          ctx,
          rows.map((row) => row.id)
        )),
      ],
      afterCommit: [
        publishTasksUpdated(ctx.userId),
        () =>
          movedEventIds.forEach((id) => schedulePushTaskBlock(ctx.userId, id)),
      ],
    };
  },
});

export const scheduleGetDay = defineOp({
  name: "schedule.get_day",
  description:
    "Read one day in the user's time zone: tasks placed on it (with their blocks) and open tasks due on it.",
  risk: "read",
  input: z.object({ date: dayKeySchema }).strict(),
  async run(ctx, input) {
    const timeZone = await userTimeZone(ctx.tx, ctx.userId);
    const dayStart = startOfZonedDay(input.date, timeZone);
    const dayEnd = startOfZonedDay(nextDayKey(input.date), timeZone);
    const tasks = await ctx.tx.task.findMany({
      where: {
        ...ctx.scope,
        isArchived: false,
        OR: [
          { scheduledStart: { gte: dayStart, lt: dayEnd } },
          {
            scheduledBlocks: {
              some: { start: { lt: dayEnd }, end: { gt: dayStart } },
            },
          },
          {
            status: { not: "completed" },
            scheduledStart: null,
            dueDate: { gte: dayStart, lt: dayEnd },
          },
        ],
      },
      orderBy: [{ scheduledStart: "asc" }, { id: "asc" }],
      include: { scheduledBlocks: { orderBy: { chunkIndex: "asc" } } },
    });
    //todo: include calendar events for the day once a scoped event reader
    // exists outside the calendar routes.
    return {
      result: {
        date: input.date,
        timeZone,
        start: dayStart.toISOString(),
        end: dayEnd.toISOString(),
        tasks: tasks.map((task) => ({
          id: task.id,
          title: task.title,
          status: task.status,
          dueDate: iso(task.dueDate),
          scheduledStart: iso(task.scheduledStart),
          scheduledEnd: iso(task.scheduledEnd),
          blocks: task.scheduledBlocks.map((block) => ({
            start: block.start.toISOString(),
            end: block.end.toISOString(),
            chunkIndex: block.chunkIndex,
            chunkCount: block.chunkCount,
            isFrozen: block.isFrozen,
          })),
        })),
      },
    };
  },
});

export const scheduleOps = [scheduleAuto, scheduleRestore, scheduleGetDay];
