import { sendConnectorWebhook } from "@/services/connectors/webhooks";
import { movedToLaterDay } from "@/services/easy-start/moves";
import { queueEasyStart } from "@/services/easy-start/queue";
import { ideaPatchRefused } from "@/services/ideas/rules";
import { pairForPatch } from "@/services/scheduling/day-floor";
import {
  SPREAD_DEFAULT_DAYS,
  spreadAcrossDays,
  spreadMinutes,
  spreadOrder,
  taskDayInZone,
} from "@/services/scheduling/spread";
import { loadSpreadDays } from "@/services/scheduling/spread-capacity";
import {
  TASK_ATTACHMENT_MAX_BYTES,
  TaskAttachmentError,
  addTaskAttachment,
  deleteTaskAttachment,
} from "@/services/tasks/attachments";
import { deadlineForPatch } from "@/services/tasks/deadline";
import { justTheDay } from "@/services/tasks/new-task-day";
import {
  planRecurringCompletion,
  upsertRecurringOccurrence,
} from "@/services/tasks/recurring-completion";
import {
  MAX_SUBTASKS,
  checkBlocker,
  entrySchema,
  normalizeSubtasks,
  partsCreateData,
  subtaskListSchema,
} from "@/services/tasks/subtasks";
import {
  hasPlacement,
  placementFields,
  planPlacement,
  writeFrozenPlacement,
} from "@/services/tasks/task-placement";
import { taskIconField } from "@/services/tasks/task-update-input";
import { recomputeTaskActuals } from "@/services/time-tracking/timeEntries";
import type { Prisma } from "@prisma/client";
import { RRule } from "rrule";
import { z } from "zod";

import { recordActivation } from "@/lib/activation-events";
import { formatInTimeZone, newDate } from "@/lib/date-utils";
import { LEGACY_FALLBACK_ENTRY } from "@/lib/easy-start-entry";
import { getPlan } from "@/lib/entitlements";
import { iconOnCreate, iconOnTitleEdit } from "@/lib/needt3/task-brand";
import { schedulePushTaskBlock } from "@/lib/task-block-push";
import { defaultTaskReminderRows } from "@/lib/task-default-reminders";
import { kindWhere, openTaskWhere } from "@/lib/tasks/open-task";
import { normalizeRecurrenceRule } from "@/lib/utils/normalize-recurrence-rules";

import { sanitizeDescriptionForStorage as sanitizeTaskDescriptionForStorage } from "../description-sanitizer";
import { OpError } from "../errors";
import {
  assertProjectActive,
  dateInputSchema,
  dayKeySchema,
  findScopedTask,
  isoOrNull,
  moveInstantToDay,
  nextDayKey,
  publishTasksUpdated,
  startOfZonedDay,
  taskInclude,
  taskView,
  touched,
  userTimeZone,
} from "../helpers";
import { defineOp } from "../types";
import type { OpContext, TouchedRow } from "../types";
import {
  IDEA_NO_DATES,
  convertTask,
  createIdeaRow,
  sourceForActor,
} from "./idea-core";
import {
  assertGoalUsable,
  assertProjectUsable,
  assertTagsOwned,
} from "./task-asserts";
import {
  type BlockSnapshot,
  type RestorableFields,
  activity,
  blockSnapshot,
  pickRestorable,
  replaceBlocks,
  restorableFields,
  restorableToData,
  snapshotBlocks,
} from "./task-snapshots";

const taskId = z.string().min(1);
/** NONE is "No priority"; it is stored in the legacy `priority` column. */
const priority = z.enum(["NONE", "LOW", "MEDIUM", "HIGH", "URGENT"]);
/** An RRULE such as FREQ=WEEKLY;BYDAY=MO. Parsed, not just shaped. */
const recurrenceRule = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(
    (value) => {
      try {
        RRule.fromString(normalizeRecurrenceRule(value) ?? "");
        return true;
      } catch {
        return false;
      }
    },
    { message: "Expected an RRULE such as FREQ=WEEKLY;BYDAY=MO" }
  );
const estimate = z.number().int().min(5).max(1440);
const OPEN_STATUSES = ["todo", "in_progress"] as const;
/** The most tasks one spread (or its undo) moves. */
const SPREAD_MAX_TASKS = 100;

/** Hours: a schedule the task's planner owns, as PUT /api/tasks/[id] checks it. */
async function assertScheduleOwned(
  ctx: OpContext,
  scheduleId: string,
  userId: string
) {
  const schedule = await ctx.tx.workSchedule.findFirst({
    where: { id: scheduleId, userId },
    select: { id: true },
  });
  if (!schedule) throw new OpError("INVALID_INPUT", "Unknown work schedule");
}

/** A refused placement as an op error: 409 is a conflict, the rest bad input. */
function placementError(plan: { status: number; error: string }) {
  return new OpError(
    plan.status === 409 ? "CONFLICT" : "INVALID_INPUT",
    plan.error
  );
}

// ---------------------------------------------------------------- read ops

export const taskList = defineOp({
  name: "task.list",
  description:
    "List tasks in the workspace. Filters: status (open, completed, all), projectId, text query, kind (task by default; idea or any to list ideas, the optional things offered as cards).",
  risk: "read",
  input: z
    .object({
      status: z.enum(["open", "completed", "all"]).default("open"),
      kind: z.enum(["task", "idea", "any"]).default("task"),
      projectId: z.string().min(1).optional(),
      query: z.string().min(1).max(200).optional(),
      includeArchived: z.boolean().default(false),
      limit: z.number().int().min(1).max(200).default(50),
    })
    .strict(),
  async run(ctx, input) {
    const tasks = await ctx.tx.task.findMany({
      where: {
        ...ctx.scope,
        // Ideas only when the caller asks: an agent that lists tasks never sees
        // one by surprise.
        ...kindWhere(input.kind, ctx.userId),
        ...(input.includeArchived
          ? {}
          : { isArchived: false, trashedAt: null }),
        ...(input.status === "open"
          ? { status: { in: [...OPEN_STATUSES] } }
          : input.status === "completed"
            ? { status: "completed" }
            : {}),
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(input.query
          ? { title: { contains: input.query, mode: "insensitive" as const } }
          : {}),
      },
      orderBy: [{ scheduledStart: "asc" }, { dueDate: "asc" }, { id: "asc" }],
      take: input.limit,
      include: taskInclude,
    });
    return { result: { tasks: tasks.map(taskView) } };
  },
});

export const taskGet = defineOp({
  name: "task.get",
  description: "Read one task by id, including archived tasks.",
  risk: "read",
  input: z.object({ taskId }).strict(),
  async run(ctx, input) {
    const task = await findScopedTask(ctx, input.taskId, {
      includeArchived: true,
    });
    return { result: { task: taskView(task) } };
  },
});

// ---------------------------------------------------------------- writes

export const taskCreate = defineOp({
  name: "task.create",
  description:
    "Create a task. Undo archives it. With start (ISO 8601, or a wall-clock time in the user's zone) the task is placed at that time and pinned there, as a drop on the calendar does, and autoSchedule defaults to false; without it, scheduling is separate: call schedule.auto to place it. For a person who chose Just the day in Settings, a task with neither start nor autoSchedule gets a day and no time.",
  risk: "reversible",
  input: z
    .object({
      title: z.string().trim().min(1).max(160),
      /** A brand or category key; unset, the brand the title names is stored. */
      icon: taskIconField.optional(),
      notes: z.string().max(20000).optional(),
      dueDate: dateInputSchema.optional(),
      priority: priority.optional(),
      projectId: z.string().min(1).optional(),
      tagIds: z.array(z.string().min(1)).max(50).optional(),
      estimateMinutes: estimate.optional(),
      recurrenceRule: recurrenceRule.optional(),
      scheduleId: z.string().min(1).optional(),
      start: placementFields.start,
      autoSchedule: placementFields.autoSchedule,
      entry: entrySchema.optional(),
      subtasks: subtaskListSchema.optional(),
      dependsOnId: z.string().min(1).optional(),
      goalId: z.string().min(1).optional(),
      /** `idea` saves an optional thing (no date, no schedule) instead of a task. */
      kind: z.enum(["task", "idea"]).optional(),
    })
    .strict(),
  async run(ctx, input) {
    if (input.projectId) await assertProjectUsable(ctx, input.projectId);
    if (input.goalId) await assertGoalUsable(ctx, input.goalId);
    if (input.kind === "idea") {
      // Refused, not dropped: a client that sends a date to an idea has a
      // different idea of what it is making.
      if (
        input.dueDate !== undefined ||
        input.recurrenceRule !== undefined ||
        input.start !== undefined ||
        input.autoSchedule === true ||
        input.scheduleId !== undefined ||
        input.dependsOnId !== undefined
      ) {
        throw new OpError("INVALID_INPUT", IDEA_NO_DATES);
      }
      if (input.tagIds) await assertTagsOwned(ctx, input.tagIds);
      return createIdeaRow(ctx, {
        title: input.title,
        notes: input.notes,
        projectId: input.projectId,
        goalId: input.goalId,
        tagIds: input.tagIds,
        estimateMinutes: input.estimateMinutes,
        priority: input.priority,
        source: sourceForActor(ctx.actor),
      });
    }
    if (input.dependsOnId) {
      const blocker = await checkBlocker(
        { userId: ctx.userId, workspace: ctx.workspace },
        input.dependsOnId
      );
      if (!blocker.ok) throw new OpError("INVALID_INPUT", blocker.error);
    }
    const subtasks = normalizeSubtasks(input.subtasks);
    if (input.tagIds) await assertTagsOwned(ctx, input.tagIds);
    if (input.scheduleId)
      await assertScheduleOwned(ctx, input.scheduleId, ctx.userId);
    const rule = input.recurrenceRule
      ? normalizeRecurrenceRule(input.recurrenceRule)
      : undefined;
    const due = input.dueDate ? newDate(input.dueDate) : undefined;
    // `start` places and pins it as the calendar does (see task-placement).
    const plan = await planPlacement({
      userId: ctx.userId,
      schedulingUserId: ctx.userId,
      task: {
        scheduledStart: null,
        scheduledEnd: null,
        estimatedMinutes: input.estimateMinutes ?? null,
        duration: null,
      },
      placement: { start: input.start, autoSchedule: input.autoSchedule },
    });
    if (plan && !plan.ok) throw placementError(plan);
    const placed = plan?.data ?? {};
    const dayOnly = await justTheDay({
      userId: ctx.userId,
      workspace: ctx.workspace,
      decided: input.start !== undefined || input.autoSchedule !== undefined,
      dueDate: due,
      minutes: input.estimateMinutes,
      db: ctx.tx,
    });
    const task = await ctx.tx.task.create({
      data: {
        userId: ctx.userId,
        workspaceId: ctx.workspaceId,
        assigneeId: ctx.userId,
        title: input.title,
        icon: iconOnCreate(input.title, input.icon),
        description: sanitizeTaskDescriptionForStorage(input.notes),
        status: "todo",
        priorityLevel:
          input.priority && input.priority !== "NONE"
            ? input.priority
            : "MEDIUM",
        ...(input.priority === "NONE" ? { priority: "none" } : {}),
        isRecurring: !!rule,
        recurrenceRule: rule,
        scheduleId: input.scheduleId,
        projectId: input.projectId,
        ...(input.goalId ? { goalId: input.goalId } : {}),
        ...(input.dependsOnId ? { dependsOnId: input.dependsOnId } : {}),
        entry: input.entry ?? null,
        parts: partsCreateData(subtasks),
        estimatedMinutes: input.estimateMinutes,
        duration: input.estimateMinutes,
        // A placed task without a due date is due on its placed day.
        dueDate: due ?? placed.dueDate,
        deadline: due,
        // Same as /api/connect/tasks: the scheduler may place it. Unlike that
        // route nothing is placed yet, so autoScheduled stays false until
        // schedule.auto (or the next scheduler run) places it.
        isAutoScheduled: placed.isAutoScheduled ?? input.autoSchedule ?? true,
        autoScheduled: false,
        scheduleLocked: placed.scheduleLocked ?? false,
        scheduledStart: placed.scheduledStart,
        scheduledEnd: placed.scheduledEnd,
        ...dayOnly,
        ...(input.tagIds?.length
          ? { tags: { connect: input.tagIds.map((id) => ({ id })) } }
          : {}),
        activities: {
          create: {
            workspaceId: ctx.workspaceId,
            actorId: ctx.userId,
            action: "CREATED",
          },
        },
      },
      include: taskInclude,
    });
    // Same default reminders as POST /api/tasks.
    await ctx.tx.taskReminder.createMany({
      data: defaultTaskReminderRows(
        await getPlan(ctx.userId),
        task,
        task.assigneeId ?? ctx.userId
      ),
      skipDuplicates: true,
    });
    if (plan?.ok && plan.frozen) {
      await writeFrozenPlacement(
        { taskId: task.id, userId: ctx.userId, ...plan.frozen },
        ctx.tx
      );
    }
    return {
      result: { task: taskView(task) },
      before: null,
      // Archiving releases the placed time and its block along with the task.
      inverse: { op: "task.archive", input: { taskId: task.id } },
      touched: [touched("task", task, null)],
      afterCommit: [
        ...(plan?.ok && plan.frozen
          ? [() => schedulePushTaskBlock(ctx.userId, task.id)]
          : []),
        publishTasksUpdated(ctx.userId),
        /* After commit: an op that throws and rolls back records nothing. */
        () =>
          recordActivation("task_created", ctx.userId, { source: ctx.actor }),
        // Always easy start: a task made with no entry gets one.
        () => queueEasyStart(task),
      ],
    };
  },
});

export const taskUpdate = defineOp({
  name: "task.update",
  description:
    "Change a task's title, notes, due date, deadline (follows the due date unless set), priority (NONE clears it), project, goal (goalId; null unlinks), tags, estimate, repeat (an RRULE, or null to stop repeating) or hours (a work schedule id). Placement: start places the task at that time and pins it (the due day becomes that day), pinned pins it where it is or hands it back to the scheduler, autoSchedule turns the scheduler on or off for it; a blocked-out time is refused. Undo writes the previous values back, the placement and its pinned block included.",
  risk: "reversible",
  input: z
    .object({
      taskId,
      title: z.string().trim().min(1).max(160).optional(),
      /** A brand or category key; null clears it back to automatic. */
      icon: taskIconField.nullable().optional(),
      notes: z.string().max(20000).nullable().optional(),
      dueDate: dateInputSchema.nullable().optional(),
      deadline: dateInputSchema.nullable().optional(),
      priority: priority.optional(),
      projectId: z.string().min(1).nullable().optional(),
      tagIds: z.array(z.string().min(1)).max(50).optional(),
      estimateMinutes: estimate.nullable().optional(),
      recurrenceRule: recurrenceRule.nullable().optional(),
      scheduleId: z.string().min(1).nullable().optional(),
      goalId: z.string().min(1).nullable().optional(),
      /** `idea` turns the task into an idea (its dates are cleared, undo restores them); `task` turns an idea into a plain task. Send it alone. */
      kind: z.enum(["task", "idea"]).optional(),
      ...placementFields,
    })
    .strict()
    .refine((value) => Object.keys(value).length > 1, {
      message: "Nothing to update",
    }),
  async run(ctx, input) {
    const task = await findScopedTask(ctx, input.taskId);
    assertProjectActive(task);
    if (input.kind !== undefined) {
      if (Object.keys(input).length > 2) {
        throw new OpError(
          "INVALID_INPUT",
          "Change kind on its own, without other fields"
        );
      }
      return convertTask(ctx, task, {
        to: input.kind,
        source: sourceForActor(ctx.actor),
      });
    }
    if (task.kind === "IDEA" && ideaPatchRefused(input)) {
      throw new OpError("INVALID_INPUT", IDEA_NO_DATES);
    }
    const data: Prisma.TaskUncheckedUpdateInput = {};
    const keys: (keyof RestorableFields)[] = [];

    if (input.title !== undefined) {
      data.title = input.title;
      keys.push("title");
      // An icon the old title put there follows the new one; the person's own stays.
      const icon = iconOnTitleEdit(task, input.title, input.icon);
      if (icon !== undefined) {
        data.icon = icon;
        keys.push("icon");
      }
      // A new title is a new thing for the idea sweep to look at.
      if (task.ideaCheckedAt) {
        data.ideaCheckedAt = null;
        keys.push("ideaCheckedAt");
      }
    }
    // A caller that echoes the stored icon back is not choosing one.
    if (
      input.icon !== undefined &&
      (input.icon || null) !== task.icon &&
      !keys.includes("icon")
    ) {
      data.icon = input.icon || null;
      keys.push("icon");
    }
    if (input.notes !== undefined) {
      data.description =
        input.notes === null
          ? null
          : (sanitizeTaskDescriptionForStorage(input.notes) ?? null);
      keys.push("description");
    }
    if (input.dueDate !== undefined || input.deadline !== undefined) {
      const due =
        input.dueDate === undefined
          ? undefined
          : input.dueDate
            ? newDate(input.dueDate)
            : null;
      const hard =
        input.deadline === undefined
          ? undefined
          : input.deadline
            ? newDate(input.deadline)
            : null;
      if (due !== undefined) {
        data.dueDate = due;
        keys.push("dueDate");
        const pair = pairForPatch(task, due, "limit");
        if (pair !== undefined) {
          data.availableFrom = pair;
          keys.push("availableFrom");
        }
      }
      // An explicit deadline wins; a moved due date drags an equal one along.
      const nextDeadline = deadlineForPatch(task, {
        dueDate: due,
        deadline: hard,
      });
      if (nextDeadline !== undefined) {
        data.deadline = nextDeadline;
        keys.push("deadline");
      }
    }
    if (input.priority !== undefined) {
      if (input.priority === "NONE") {
        data.priority = "none";
        keys.push("priority");
      } else {
        data.priorityLevel = input.priority;
        // Picking a real priority ends "No priority".
        data.priority = null;
        keys.push("priorityLevel", "priority");
      }
    }
    if (input.recurrenceRule !== undefined) {
      const rule = input.recurrenceRule
        ? normalizeRecurrenceRule(input.recurrenceRule)
        : null;
      data.recurrenceRule = rule;
      data.isRecurring = !!rule;
      keys.push("recurrenceRule", "isRecurring");
    }
    if (input.scheduleId !== undefined) {
      if (input.scheduleId)
        await assertScheduleOwned(
          ctx,
          input.scheduleId,
          task.assigneeId ?? ctx.userId
        );
      data.scheduleId = input.scheduleId;
      keys.push("scheduleId");
    }
    if (input.projectId !== undefined) {
      if (input.projectId) await assertProjectUsable(ctx, input.projectId);
      data.projectId = input.projectId;
      keys.push("projectId");
      // A step belongs to a stage of its own project: leaving it clears the link.
      if (input.projectId !== task.projectId && task.roadmapStageId) {
        data.roadmapStageId = null;
        keys.push("roadmapStageId");
      }
    }
    if (input.goalId !== undefined) {
      if (input.goalId) await assertGoalUsable(ctx, input.goalId);
      data.goalId = input.goalId;
      keys.push("goalId");
    }
    if (input.estimateMinutes !== undefined) {
      data.estimatedMinutes = input.estimateMinutes;
      data.duration = input.estimateMinutes;
      keys.push("estimatedMinutes", "duration");
    }
    if (input.tagIds) await assertTagsOwned(ctx, input.tagIds);

    // Placing by hand goes through the rule the connector and the app share.
    const placementInput = {
      start: input.start,
      pinned: input.pinned,
      autoSchedule: input.autoSchedule,
    };
    const placing = hasPlacement(placementInput);
    let frozen: { start: Date; end: Date } | null = null;
    if (placing) {
      const plan = await planPlacement({
        userId: ctx.userId,
        schedulingUserId: task.assigneeId,
        task,
        placement: placementInput,
        estimatedMinutes: input.estimateMinutes,
      });
      if (plan && !plan.ok) throw placementError(plan);
      if (plan) {
        const { dueDate, ...placed } = plan.data;
        Object.assign(data, placed);
        keys.push(...(Object.keys(placed) as (keyof RestorableFields)[]));
        // The placed day becomes the due day, as in the app; an explicit
        // dueDate in the same call wins and the deadline is left alone.
        if (dueDate && input.dueDate === undefined) {
          data.dueDate = dueDate;
          keys.push("dueDate");
          const pair = pairForPatch(task, dueDate, "limit");
          if (pair !== undefined) {
            data.availableFrom = pair;
            keys.push("availableFrom");
          }
        }
        frozen = plan.frozen;
      }
    }

    // Always easy start: a move to a later day counts, by hand or not.
    if (
      movedToLaterDay(
        task,
        {
          dueDate: data.dueDate as Date | string | null | undefined,
          scheduledStart: data.scheduledStart as
            | Date
            | string
            | null
            | undefined,
        },
        await userTimeZone(ctx.tx, ctx.userId)
      )
    ) {
      data.rescheduleCount = { increment: 1 };
      keys.push("rescheduleCount");
    }

    const fields = pickRestorable(task, keys);
    const previousTagIds = task.tags.map((tag) => tag.id);
    // The frozen block replaces every block of the task, so undo puts them all back.
    const blocks = frozen ? await snapshotBlocks(ctx, task.id) : undefined;
    const updated = await ctx.tx.task.update({
      where: { id: task.id },
      data: {
        ...data,
        ...(input.tagIds
          ? { tags: { set: input.tagIds.map((id) => ({ id })) } }
          : {}),
        ...activity(ctx, "UPDATED", task.workspaceId),
      },
      include: taskInclude,
    });
    if (frozen && task.assigneeId) {
      await writeFrozenPlacement(
        { taskId: task.id, userId: task.assigneeId, ...frozen },
        ctx.tx
      );
    }
    // A stage that leaves its project frees the steps that sat under it.
    if (
      input.projectId !== undefined &&
      input.projectId !== task.projectId &&
      task.isMilestone
    ) {
      await ctx.tx.task.updateMany({
        where: { roadmapStageId: task.id },
        data: { roadmapStageId: null },
      });
    }
    const schedulingUserId = task.assigneeId ?? ctx.userId;

    return {
      result: { task: taskView(updated) },
      before: {
        fields,
        ...(input.tagIds ? { tagIds: previousTagIds } : {}),
        ...(blocks ? { blocks } : {}),
      },
      inverse: {
        op: "task.restore",
        input: {
          taskId: task.id,
          fields,
          ...(input.tagIds ? { tagIds: previousTagIds } : {}),
          ...(blocks ? { blocks } : {}),
        },
      },
      touched: [touched("task", updated, task)],
      afterCommit: [
        ...(placing
          ? [() => schedulePushTaskBlock(schedulingUserId, task.id)]
          : []),
        publishTasksUpdated(ctx.userId),
      ],
    };
  },
});

/**
 * Completing a series: the occurrence is recorded as its own finished task
 * and the same task jumps to its next date, exactly as PUT /api/tasks/[id]
 * does. A series with no next date is simply completed.
 */
async function completeOccurrence(
  ctx: OpContext,
  task: Awaited<ReturnType<typeof findScopedTask>>
) {
  const now = newDate();
  let plan: ReturnType<typeof planRecurringCompletion>;
  try {
    plan = planRecurringCompletion(task, now);
  } catch {
    throw new OpError("INVALID_INPUT", "The task's repeat rule cannot be read");
  }
  if (plan.duplicate) {
    return { result: { task: taskView(task), changed: false } };
  }
  const keys: (keyof RestorableFields)[] = [
    "status",
    "completedAt",
    "dueDate",
    "startDate",
    "scheduledStart",
    "scheduledEnd",
    "lastCompletedDate",
  ];
  const fields = pickRestorable(task, keys);
  await upsertRecurringOccurrence(ctx.tx, task, plan.completion, ctx.userId);
  const data: Prisma.TaskUncheckedUpdateInput = plan.advance
    ? { ...plan.advance }
    : { status: "completed", completedAt: now };
  const updated = await ctx.tx.task.update({
    where: { id: task.id },
    data: { ...data, ...activity(ctx, "UPDATED", task.workspaceId) },
    include: taskInclude,
  });
  const schedulingUserId = task.assigneeId ?? ctx.userId;
  return {
    result: { task: taskView(updated), changed: true },
    before: { fields },
    inverse: {
      op: "task.restore",
      input: {
        taskId: task.id,
        fields,
        removeOccurrenceAt: plan.completion.occurrenceAt.toISOString(),
      },
    },
    touched: [touched("task", updated, task)],
    afterCommit: [
      () => schedulePushTaskBlock(schedulingUserId, task.id),
      () =>
        sendConnectorWebhook({
          userId: ctx.userId,
          event: "task.completed",
          payload: { taskId: updated.id, title: updated.title },
        }).then(() => undefined),
      publishTasksUpdated(ctx.userId),
    ],
  };
}

export const taskComplete = defineOp({
  name: "task.complete",
  description:
    "Mark a task completed. Undo reopens it with its previous status.",
  risk: "reversible",
  input: z.object({ taskId }).strict(),
  async run(ctx, input) {
    const task = await findScopedTask(ctx, input.taskId);
    assertProjectActive(task);
    if (task.kind === "IDEA") {
      throw new OpError(
        "INVALID_INPUT",
        "An idea is never completed. Take it to make it a task, or archive it."
      );
    }
    if (task.status === "completed") {
      return { result: { task: taskView(task), changed: false } };
    }
    if (task.isRecurring && task.recurrenceRule) {
      return completeOccurrence(ctx, task);
    }
    const fields = pickRestorable(task, ["status", "completedAt"]);
    const updated = await ctx.tx.task.update({
      where: { id: task.id },
      data: {
        status: "completed",
        completedAt: newDate(),
        ...activity(ctx, "UPDATED", task.workspaceId),
      },
      include: taskInclude,
    });
    const schedulingUserId = task.assigneeId ?? ctx.userId;
    return {
      result: { task: taskView(updated), changed: true },
      before: { fields },
      inverse: { op: "task.restore", input: { taskId: task.id, fields } },
      touched: [touched("task", updated, task)],
      afterCommit: [
        () => schedulePushTaskBlock(schedulingUserId, task.id),
        () => recomputeTaskActuals(task.id).then(() => undefined),
        () =>
          sendConnectorWebhook({
            userId: ctx.userId,
            event: "task.completed",
            payload: { taskId: updated.id, title: updated.title },
          }).then(() => undefined),
        publishTasksUpdated(ctx.userId),
      ],
    };
  },
});

export const taskUncomplete = defineOp({
  name: "task.uncomplete",
  description: "Reopen a completed task. Undo completes it again.",
  risk: "reversible",
  input: z
    .object({ taskId, status: z.enum(OPEN_STATUSES).default("todo") })
    .strict(),
  async run(ctx, input) {
    const task = await findScopedTask(ctx, input.taskId);
    if (task.status !== "completed") {
      return { result: { task: taskView(task), changed: false } };
    }
    const fields = pickRestorable(task, ["status", "completedAt"]);
    const updated = await ctx.tx.task.update({
      where: { id: task.id },
      data: {
        status: input.status,
        completedAt: null,
        ...activity(ctx, "UPDATED", task.workspaceId),
      },
      include: taskInclude,
    });
    return {
      result: { task: taskView(updated), changed: true },
      before: { fields },
      inverse: { op: "task.restore", input: { taskId: task.id, fields } },
      touched: [touched("task", updated, task)],
      afterCommit: [publishTasksUpdated(ctx.userId)],
    };
  },
});

export const taskArchive = defineOp({
  name: "task.archive",
  description:
    "Archive a task and release its scheduled time. Undo restores it with its previous placement.",
  risk: "reversible",
  input: z.object({ taskId }).strict(),
  async run(ctx, input) {
    const task = await findScopedTask(ctx, input.taskId, {
      includeArchived: true,
    });
    if (task.isArchived) {
      return { result: { task: taskView(task), changed: false } };
    }
    const fields = pickRestorable(task, [
      "isArchived",
      "archivedAt",
      "scheduledStart",
      "scheduledEnd",
      "scheduleLocked",
    ]);
    const schedulingUserId = task.assigneeId ?? ctx.userId;
    const blocks = await snapshotBlocks(ctx, task.id, schedulingUserId);
    const updated = await ctx.tx.task.update({
      where: { id: task.id },
      data: {
        isArchived: true,
        archivedAt: newDate(),
        scheduledStart: null,
        scheduledEnd: null,
        scheduleLocked: false,
        ...activity(ctx, "ARCHIVED", task.workspaceId),
      },
      include: taskInclude,
    });
    // Same scope as DELETE /api/tasks/[id]: only the scheduling user's blocks.
    await ctx.tx.scheduledBlock.deleteMany({
      where: { taskId: task.id, userId: schedulingUserId },
    });
    return {
      result: { task: taskView(updated), changed: true },
      before: { fields, blocks },
      inverse: {
        op: "task.restore",
        input: {
          taskId: task.id,
          fields,
          blocks,
          blocksUserId: schedulingUserId,
        },
      },
      touched: [touched("task", updated, task)],
      afterCommit: [
        () => schedulePushTaskBlock(schedulingUserId, task.id),
        publishTasksUpdated(ctx.userId),
      ],
    };
  },
});

export const taskUnarchive = defineOp({
  name: "task.unarchive",
  description: "Bring an archived task back. Undo archives it again.",
  risk: "reversible",
  input: z.object({ taskId }).strict(),
  async run(ctx, input) {
    const task = await findScopedTask(ctx, input.taskId, {
      includeArchived: true,
    });
    if (!task.isArchived) {
      return { result: { task: taskView(task), changed: false } };
    }
    const updated = await ctx.tx.task.update({
      where: { id: task.id },
      data: {
        isArchived: false,
        archivedAt: null,
        ...activity(ctx, "UPDATED", task.workspaceId),
      },
      include: taskInclude,
    });
    return {
      result: { task: taskView(updated), changed: true },
      before: { fields: pickRestorable(task, ["isArchived", "archivedAt"]) },
      inverse: { op: "task.archive", input: { taskId: task.id } },
      touched: [touched("task", updated, task)],
      afterCommit: [publishTasksUpdated(ctx.userId)],
    };
  },
});

export const taskTrash = defineOp({
  name: "task.trash",
  description:
    "Move a task to Trash (the same Trash the app shows, kept 30 days). Its scheduled time is released and the scheduler leaves it alone. Undo, or Restore in Trash, brings it back.",
  risk: "reversible",
  input: z.object({ taskId }).strict(),
  async run(ctx, input) {
    const task = await findScopedTask(ctx, input.taskId, {
      includeArchived: true,
    });
    if (task.trashedAt) {
      return { result: { task: taskView(task), changed: false } };
    }
    const fields = pickRestorable(task, [
      "trashedAt",
      "scheduledStart",
      "scheduledEnd",
      "scheduleLocked",
      "isAutoScheduled",
      "autoScheduled",
    ]);
    const schedulingUserId = task.assigneeId ?? ctx.userId;
    const blocks = await snapshotBlocks(ctx, task.id, schedulingUserId);
    const updated = await ctx.tx.task.update({
      where: { id: task.id },
      data: {
        trashedAt: newDate(),
        scheduledStart: null,
        scheduledEnd: null,
        scheduleLocked: false,
        // isAutoScheduled / autoScheduled stay as they were: the scheduler
        // skips trashed tasks by trashedAt, and a restore from the app (which
        // clears only trashedAt) then hands the task back to the scheduler.
        ...activity(ctx, "ARCHIVED", task.workspaceId),
      },
      include: taskInclude,
    });
    await ctx.tx.scheduledBlock.deleteMany({
      where: { taskId: task.id, userId: schedulingUserId },
    });
    return {
      result: { task: taskView(updated), changed: true },
      before: { fields, blocks },
      inverse: {
        op: "task.restore",
        input: {
          taskId: task.id,
          fields,
          blocks,
          blocksUserId: schedulingUserId,
        },
      },
      touched: [touched("task", updated, task)],
      afterCommit: [
        () => schedulePushTaskBlock(schedulingUserId, task.id),
        publishTasksUpdated(ctx.userId),
      ],
    };
  },
});

export const taskMoveToDay = defineOp({
  name: "task.move_to_day",
  description:
    "Move a task to another day in the user's time zone. A placed task keeps its time of day; an unplaced task gets that day as its due date. Undo restores the previous dates and blocks.",
  risk: "reversible",
  input: z.object({ taskId, date: dayKeySchema }).strict(),
  async run(ctx, input) {
    const task = await findScopedTask(ctx, input.taskId);
    assertProjectActive(task);
    if (task.kind === "IDEA") throw new OpError("INVALID_INPUT", IDEA_NO_DATES);
    const timeZone = await userTimeZone(ctx.tx, ctx.userId);
    const blocks = await snapshotBlocks(ctx, task.id);

    const data: Prisma.TaskUncheckedUpdateInput = {};
    let shiftMs = 0;
    if (task.scheduledStart && task.scheduledEnd) {
      const start = moveInstantToDay(task.scheduledStart, input.date, timeZone);
      shiftMs = start.getTime() - task.scheduledStart.getTime();
      data.scheduledStart = start;
      data.scheduledEnd = newDate(task.scheduledEnd.getTime() + shiftMs);
    } else {
      data.dueDate = startOfZonedDay(input.date, timeZone);
      data.availableFrom = pairForPatch(task, data.dueDate as Date, "day");
    }
    // Always easy start: a move to a later day counts.
    const later = movedToLaterDay(
      task,
      {
        dueDate: data.dueDate as Date | undefined,
        scheduledStart: data.scheduledStart as Date | undefined,
      },
      timeZone
    );
    if (later) data.rescheduleCount = { increment: 1 };
    const fields = pickRestorable(task, [
      "scheduledStart",
      "scheduledEnd",
      "dueDate",
      "availableFrom",
      ...(later ? (["rescheduleCount"] as const) : []),
    ]);

    const updated = await ctx.tx.task.update({
      where: { id: task.id },
      data: { ...data, ...activity(ctx, "UPDATED", task.workspaceId) },
      include: taskInclude,
    });
    if (shiftMs && blocks.length) {
      await replaceBlocks(
        ctx,
        task.id,
        blocks.map((block) => ({
          ...block,
          start: newDate(
            newDate(block.start).getTime() + shiftMs
          ).toISOString(),
          end: newDate(newDate(block.end).getTime() + shiftMs).toISOString(),
        }))
      );
    }
    const schedulingUserId = task.assigneeId ?? ctx.userId;
    return {
      result: { task: taskView(updated) },
      before: { fields, blocks },
      inverse: {
        op: "task.restore",
        input: { taskId: task.id, fields, blocks },
      },
      touched: [touched("task", updated, task)],
      afterCommit: [
        () => schedulePushTaskBlock(schedulingUserId, task.id),
        publishTasksUpdated(ctx.userId),
      ],
    };
  },
});

/** Inverse-only: writes a field snapshot (and optionally tags and blocks) back. */
export const taskRestore = defineOp({
  name: "task.restore",
  description: "Write a stored task snapshot back. Used only by undo.",
  risk: "reversible",
  internal: true,
  input: z
    .object({
      taskId,
      fields: restorableFields,
      tagIds: z.array(z.string()).optional(),
      /** Undo of completing a series: drop the finished occurrence it made. */
      removeOccurrenceAt: z.string().datetime({ offset: true }).optional(),
      blocks: z.array(blockSnapshot).optional(),
      blocksUserId: z.string().optional(),
      /** Undo of `task.simplify`: the subtasks it added. */
      removePartIds: z.array(z.string()).max(MAX_SUBTASKS).optional(),
      /** Undo of `task.simplify`: start the cooldown now and clear the reschedule
       *  count, so the next sweep or backfill leaves the task alone. */
      startCooldown: z.boolean().optional(),
      /** Undo of a task made an idea: the reminders it cancelled. */
      uncancelReminderIds: z.array(z.string()).max(50).optional(),
      /** Undo of a task made an idea: tell the idea sweep to leave it a task. */
      markIdeaChecked: z.boolean().optional(),
    })
    .strict(),
  async run(ctx, input) {
    const task = await findScopedTask(ctx, input.taskId, {
      includeArchived: true,
    });
    // A stage link is put back only while its stage still qualifies: a live
    // milestone of the project the task goes back to, itself not a step. A stage
    // trashed, archived, moved or turned into a step since means no link (and
    // never a foreign-key failure on a stage that is gone).
    let restoring: RestorableFields = input.fields;
    if (restoring.roadmapStageId) {
      const backTo =
        restoring.projectId !== undefined
          ? restoring.projectId
          : task.projectId;
      const stage = backTo
        ? await ctx.tx.task.findFirst({
            where: {
              id: restoring.roadmapStageId,
              ...ctx.scope,
              kind: "TASK",
              projectId: backTo,
              isMilestone: true,
              roadmapStageId: null,
              trashedAt: null,
              isArchived: false,
            },
            select: { id: true },
          })
        : null;
      if (!stage || stage.id === task.id) {
        restoring = { ...restoring, roadmapStageId: null };
      }
    }
    // Undoing a project move puts the task back in its old project: a link it took
    // since (to a stage of the project it is leaving) must not outlive the move.
    if (
      restoring.projectId !== undefined &&
      restoring.projectId !== task.projectId &&
      restoring.roadmapStageId === undefined &&
      task.roadmapStageId
    ) {
      restoring = { ...restoring, roadmapStageId: null };
    }
    const keys = Object.keys(restoring) as (keyof RestorableFields)[];
    const current = pickRestorable(task, keys);
    const currentBlocks = input.blocks
      ? await snapshotBlocks(ctx, task.id, input.blocksUserId)
      : undefined;
    const currentTagIds = task.tags.map((tag) => tag.id);

    if (input.removePartIds?.length) {
      await ctx.tx.taskPart.deleteMany({
        where: { id: { in: input.removePartIds }, taskId: task.id },
      });
    }
    if (input.uncancelReminderIds?.length) {
      await ctx.tx.taskReminder.updateMany({
        where: { id: { in: input.uncancelReminderIds }, taskId: task.id },
        data: { canceledAt: null },
      });
    }
    if (input.removeOccurrenceAt) {
      await ctx.tx.task.deleteMany({
        where: {
          recurrenceMasterId: task.id,
          recurrenceInstanceAt: newDate(input.removeOccurrenceAt),
        },
      });
    }
    const updated = await ctx.tx.task.update({
      where: { id: task.id },
      data: {
        ...restorableToData(restoring),
        ...(input.startCooldown
          ? { simplifiedAt: newDate(), rescheduleCount: 0 }
          : {}),
        ...(input.markIdeaChecked ? { ideaCheckedAt: newDate() } : {}),
        ...(input.tagIds
          ? { tags: { set: input.tagIds.map((id) => ({ id })) } }
          : {}),
      },
      include: taskInclude,
    });
    if (input.blocks) {
      await replaceBlocks(ctx, task.id, input.blocks, input.blocksUserId);
    }
    const schedulingUserId = task.assigneeId ?? ctx.userId;
    return {
      result: { task: taskView(updated) },
      before: { fields: current },
      inverse: {
        op: "task.restore",
        input: {
          taskId: task.id,
          fields: current,
          ...(input.tagIds ? { tagIds: currentTagIds } : {}),
          ...(currentBlocks ? { blocks: currentBlocks } : {}),
          ...(input.blocksUserId ? { blocksUserId: input.blocksUserId } : {}),
        },
      },
      touched: [touched("task", updated, task)],
      afterCommit: [
        () => schedulePushTaskBlock(schedulingUserId, task.id),
        publishTasksUpdated(ctx.userId),
      ],
    };
  },
});

/** Inverse-only: writes several task snapshots back, as one undo. */
export const taskRestoreMany = defineOp({
  name: "task.restore_many",
  description: "Write several stored task snapshots back. Used only by undo.",
  risk: "reversible",
  internal: true,
  input: z
    .object({
      items: z.array(taskRestore.input).min(1).max(SPREAD_MAX_TASKS),
    })
    .strict(),
  async run(ctx, input) {
    const owners = await ctx.tx.task.findMany({
      where: {
        id: { in: input.items.map((item) => item.taskId) },
        ...ctx.scope,
      },
      select: { id: true, assigneeId: true },
    });
    const outputs = [];
    for (const item of input.items) {
      outputs.push(await taskRestore.run(ctx, item));
    }
    return {
      result: {
        restoredTaskIds: outputs.map((output) => output.result.task.id),
      },
      before: { taskIds: input.items.map((item) => item.taskId) },
      inverse: {
        op: "task.restore_many",
        input: {
          items: outputs.map((output) => output.inverse?.input),
        },
      },
      touched: outputs.flatMap((output) => output.touched ?? []),
      afterCommit: [
        ...owners.map(
          (task) => () =>
            schedulePushTaskBlock(task.assigneeId ?? ctx.userId, task.id)
        ),
        publishTasksUpdated(ctx.userId),
      ],
    };
  },
});

/**
 * Always easy start (openspec always-easy-start): make one task easier to
 * start. Sets the entry, optionally a simpler title, and appends subtasks, in
 * one write with one inverse. A task already at the subtask cap gets only the
 * entry.
 */
export const taskSimplify = defineOp({
  name: "task.simplify",
  description:
    "Make a task easier to start: set its entry (the first small step), optionally a simpler title, and add up to 3 subtasks. Undo puts the old title and entry back and removes the subtasks it added.",
  risk: "reversible",
  input: z
    .object({
      taskId,
      entry: entrySchema,
      title: z.string().trim().min(1).max(160).optional(),
      subtasks: subtaskListSchema.max(3).optional(),
      reason: z.enum([
        "create",
        "rescheduled",
        "not_started",
        "backfill",
        "repair",
      ]),
      /** Whether an AI wrote the entry or the title-based fallback did. */
      source: z.enum(["ai", "fallback"]).optional(),
      /**
       * What the plan was made from. The task is read again inside the
       * transaction; if it no longer matches (the person edited it, or a
       * second job simplified it first) nothing is written.
       */
      expected: z
        .object({
          simplifiedAt: isoOrNull,
          entry: z.string().nullable(),
          title: z.string(),
        })
        .optional(),
    })
    .strict(),
  async run(ctx, input) {
    const task = await findScopedTask(ctx, input.taskId);
    assertProjectActive(task);
    if (task.kind === "IDEA") {
      throw new OpError("CONFLICT", "An idea is not made easier to start");
    }
    if (
      (input.reason === "create" || input.reason === "backfill") &&
      (task.entry ?? "").trim()
    ) {
      throw new OpError("CONFLICT", "The task already has a first step");
    }
    if (
      input.reason === "repair" &&
      (task.entry ?? "").trim() !== LEGACY_FALLBACK_ENTRY
    ) {
      throw new OpError(
        "CONFLICT",
        "The task no longer has the old first step"
      );
    }
    if (input.expected) {
      const seen = input.expected;
      const same =
        (task.simplifiedAt?.toISOString() ?? null) === seen.simplifiedAt &&
        (task.entry ?? null) === seen.entry &&
        task.title === seen.title;
      if (!same) {
        throw new OpError(
          "CONFLICT",
          "The task changed after its first step was prepared"
        );
      }
    }
    const fields = pickRestorable(task, [
      ...(input.title ? (["title"] as const) : []),
      "entry",
    ]);
    const drafts = normalizeSubtasks(input.subtasks);
    const existing = await ctx.tx.taskPart.findMany({
      where: { taskId: task.id },
      orderBy: { position: "desc" },
      select: { position: true },
    });
    const room = Math.max(0, MAX_SUBTASKS - existing.length);
    const start = existing.length ? existing[0].position + 1 : 0;
    const addedIds: string[] = [];
    const addedParts: { id: string; updatedAt: Date }[] = [];
    for (const [index, draft] of drafts.slice(0, room).entries()) {
      const part = await ctx.tx.taskPart.create({
        data: {
          taskId: task.id,
          title: draft.title,
          done: false,
          position: start + index,
        },
        select: { id: true, updatedAt: true },
      });
      addedIds.push(part.id);
      addedParts.push(part);
    }
    const updated = await ctx.tx.task.update({
      where: { id: task.id },
      data: {
        entry: input.entry,
        ...(input.title ? { title: input.title } : {}),
        simplifiedAt: newDate(),
        rescheduleCount: 0,
        ...activity(ctx, "UPDATED", task.workspaceId),
      },
      include: taskInclude,
    });
    return {
      result: {
        task: taskView(updated),
        entry: input.entry,
        addedSubtasks: addedIds.length,
        reason: input.reason,
      },
      before: { fields, addedPartIds: addedIds },
      inverse: {
        op: "task.restore",
        input: {
          taskId: task.id,
          fields,
          removePartIds: addedIds,
          startCooldown: true,
        },
      },
      // The added subtasks are versioned too: undo refuses (a conflict) when the
      // person ticked, renamed or deleted one, instead of dropping their work.
      touched: [
        touched("task", updated, task),
        ...addedParts.map((part) => touched("taskPart", part, null)),
      ],
      afterCommit: [publishTasksUpdated(ctx.userId)],
    };
  },
});

type SpreadRow = { taskId: string; title: string; date: string };

export const taskSpread = defineOp({
  name: "task.spread",
  description:
    "Spread open tasks over the coming days: each goes to the first day, from today, that still has room for it (that day's working hours less events, personal time and the tasks already on it). Give taskIds, or scope: today (today's tasks with no time today) or overdue (open tasks due before today). One that fits today stays on today; one that fits nowhere stays where it is. The due day moves and a placed task keeps its time of day. Undo puts every task back.",
  risk: "reversible",
  input: z
    .object({
      taskIds: z.array(taskId).min(1).max(SPREAD_MAX_TASKS).optional(),
      scope: z.enum(["today", "overdue"]).optional(),
      days: z.number().int().min(1).max(14).optional(),
      /** Only days after this one take a task (Always easy start eases a day). */
      afterDay: dayKeySchema.optional(),
      /**
       * Hold each moved task on its new day: set the scheduler's not-before
       * date to that day (so the next run does not pull it back) and never
       * invent a due date a task did not have.
       */
      notBefore: z.boolean().optional(),
    })
    .strict()
    .refine((value) => !value.taskIds !== !value.scope, {
      message: "Give either taskIds or scope",
    }),
  async run(ctx, input) {
    const timeZone = await userTimeZone(ctx.tx, ctx.userId);
    const now = newDate();
    const today = formatInTimeZone(now, timeZone, "yyyy-MM-dd");
    const todayStart = startOfZonedDay(today, timeZone);
    const tomorrowStart = startOfZonedDay(nextDayKey(today), timeZone);
    const found = await ctx.tx.task.findMany({
      where: {
        ...ctx.scope,
        ...openTaskWhere(),
        isArchived: false,
        trashedAt: null,
        noSlot: false,
        scheduleLocked: false,
        status: { in: [...OPEN_STATUSES] },
        ...(input.taskIds
          ? { id: { in: input.taskIds } }
          : input.scope === "overdue"
            ? { dueDate: { lt: tomorrowStart } }
            : {
                OR: [
                  { dueDate: { gte: todayStart, lt: tomorrowStart } },
                  { scheduledStart: { gte: todayStart, lt: tomorrowStart } },
                ],
              }),
      },
      include: { ...taskInclude, project: { select: { status: true } } },
      orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
      take: SPREAD_MAX_TASKS,
    });
    const timedToday = (task: (typeof found)[number]) =>
      !!task.scheduledStart &&
      formatInTimeZone(task.scheduledStart, timeZone, "yyyy-MM-dd") === today;
    const candidates = found.filter((task) => {
      if (task.project?.status === "archived") return false;
      if (input.taskIds) return true;
      const day = taskDayInZone(task, today, timeZone);
      return input.scope === "overdue"
        ? !!day && day < today
        : day === today && !timedToday(task);
    });
    const asked = input.taskIds;
    const ordered = spreadOrder(
      asked
        ? [...candidates].sort(
            (a, b) => asked.indexOf(a.id) - asked.indexOf(b.id)
          )
        : candidates
    );

    const afterDay = input.afterDay;
    const days = (
      await loadSpreadDays({
        userId: ctx.userId,
        workspace: ctx.workspace,
        timeZone,
        today,
        days: input.days ?? SPREAD_DEFAULT_DAYS,
        now,
        exclude: new Set(ordered.map((task) => task.id)),
      })
    ).filter((day) => !afterDay || day.date > afterDay);
    const plan = spreadAcrossDays(
      ordered.map((task) => ({ id: task.id, minutes: spreadMinutes(task) })),
      days
    );

    const byId = new Map(ordered.map((task) => [task.id, task]));
    const moved: SpreadRow[] = [];
    const stayed: SpreadRow[] = [];
    const items: Array<{
      taskId: string;
      fields: RestorableFields;
      blocks: BlockSnapshot[];
    }> = [];
    const touchedRows: TouchedRow[] = [];
    for (const { id, date } of plan.placed) {
      const task = byId.get(id)!;
      if (taskDayInZone(task, today, timeZone) === date) {
        stayed.push({ taskId: id, title: task.title, date });
        continue;
      }
      const blocks = await snapshotBlocks(ctx, task.id);
      const dueDate = startOfZonedDay(date, timeZone);
      const data: Prisma.TaskUncheckedUpdateInput = {};
      if (!input.notBefore || task.dueDate) {
        data.dueDate = dueDate;
        data.availableFrom = pairForPatch(task, dueDate, "day");
        const deadline = deadlineForPatch(task, { dueDate });
        if (deadline !== undefined) data.deadline = deadline;
      }
      if (input.notBefore) data.postponedUntil = dueDate;
      let shiftMs = 0;
      if (task.scheduledStart && task.scheduledEnd) {
        const start = moveInstantToDay(task.scheduledStart, date, timeZone);
        shiftMs = start.getTime() - task.scheduledStart.getTime();
        data.scheduledStart = start;
        data.scheduledEnd = newDate(task.scheduledEnd.getTime() + shiftMs);
      }
      // Always easy start: a spread to a later day counts like any other move
      // (the daily agent moves overdue work this way; without the count the
      // easy-start sweep never sees those tasks as rescheduled). The app's own
      // day balancing spreads with `notBefore` and is not a postponement.
      const later =
        !input.notBefore &&
        movedToLaterDay(
          task,
          {
            dueDate: data.dueDate as Date | undefined,
            scheduledStart: data.scheduledStart as Date | undefined,
          },
          timeZone
        );
      if (later) data.rescheduleCount = { increment: 1 };
      const fields = pickRestorable(task, [
        "dueDate",
        "availableFrom",
        "deadline",
        "scheduledStart",
        "scheduledEnd",
        ...(input.notBefore ? (["postponedUntil"] as const) : []),
        ...(later ? (["rescheduleCount"] as const) : []),
      ]);
      const updated = await ctx.tx.task.update({
        where: { id: task.id },
        data: { ...data, ...activity(ctx, "UPDATED", task.workspaceId) },
        select: { id: true, updatedAt: true },
      });
      if (shiftMs && blocks.length) {
        await replaceBlocks(
          ctx,
          task.id,
          blocks.map((block) => ({
            ...block,
            start: newDate(
              newDate(block.start).getTime() + shiftMs
            ).toISOString(),
            end: newDate(newDate(block.end).getTime() + shiftMs).toISOString(),
          }))
        );
      }
      items.push({ taskId: task.id, fields, blocks });
      touchedRows.push(touched("task", updated, task));
      moved.push({ taskId: id, title: task.title, date });
    }

    return {
      result: {
        today,
        moved,
        stayed,
        unplaced: plan.unplaced.map((id) => ({
          taskId: id,
          title: byId.get(id)!.title,
        })),
      },
      before: { items },
      inverse: items.length
        ? { op: "task.restore_many", input: { items } }
        : null,
      touched: touchedRows,
      afterCommit: items.length
        ? [
            ...moved.map(({ taskId: id }) => {
              const owner = byId.get(id)!.assigneeId ?? ctx.userId;
              return () => schedulePushTaskBlock(owner, id);
            }),
            publishTasksUpdated(ctx.userId),
          ]
        : [],
    };
  },
});

/** Base64 of a 4 MB file is a third longer. */
const ATTACHMENT_BASE64_MAX =
  Math.ceil((TASK_ATTACHMENT_MAX_BYTES * 4) / 3) + 8;

async function removeAttachment(
  ctx: OpContext,
  input: { taskId: string; attachmentId: string }
) {
  const task = await findScopedTask(ctx, input.taskId);
  assertProjectActive(task);
  try {
    await deleteTaskAttachment(task.id, input.attachmentId, ctx.tx);
  } catch (error) {
    if (error instanceof TaskAttachmentError)
      throw new OpError("NOT_FOUND", error.message);
    throw error;
  }
  return { result: { removed: input.attachmentId } };
}

export const taskAttach = defineOp({
  name: "task.attach",
  description:
    "Attach a file to a task: an image (JPEG, PNG, WebP, GIF) or a PDF, up to 4 MB, ten per task. contentBase64 holds the file's bytes; the type is read from them. Undo removes it.",
  risk: "reversible",
  input: z
    .object({
      taskId,
      name: z.string().trim().min(1).max(240),
      contentBase64: z.string().min(1).max(ATTACHMENT_BASE64_MAX),
    })
    .strict(),
  async run(ctx, input) {
    const task = await findScopedTask(ctx, input.taskId);
    assertProjectActive(task);
    let attachment;
    try {
      attachment = await addTaskAttachment(
        {
          taskId: task.id,
          userId: ctx.userId,
          name: input.name,
          bytes: Buffer.from(input.contentBase64, "base64"),
        },
        ctx.tx
      );
    } catch (error) {
      if (error instanceof TaskAttachmentError)
        throw new OpError("INVALID_INPUT", error.message);
      throw error;
    }
    return {
      result: { attachment },
      inverse: {
        op: "task.attachment_remove",
        input: { taskId: task.id, attachmentId: attachment.id },
      },
      afterCommit: [publishTasksUpdated(ctx.userId)],
    };
  },
});

export const taskDetach = defineOp({
  name: "task.detach",
  description:
    "Remove a file from a task. The file's bytes are deleted and cannot be restored.",
  risk: "irreversible",
  input: z.object({ taskId, attachmentId: z.string().min(1) }).strict(),
  async run(ctx, input) {
    const out = await removeAttachment(ctx, input);
    return { ...out, afterCommit: [publishTasksUpdated(ctx.userId)] };
  },
});

/** Inverse-only: undoes `task.attach`. */
export const taskAttachmentRemove = defineOp({
  name: "task.attachment_remove",
  description: "Remove a just-added attachment. Used only by undo.",
  risk: "reversible",
  internal: true,
  input: z.object({ taskId, attachmentId: z.string().min(1) }).strict(),
  async run(ctx, input) {
    const out = await removeAttachment(ctx, input);
    return { ...out, afterCommit: [publishTasksUpdated(ctx.userId)] };
  },
});

export const taskOps = [
  taskList,
  taskGet,
  taskCreate,
  taskUpdate,
  taskComplete,
  taskUncomplete,
  taskArchive,
  taskUnarchive,
  taskTrash,
  taskMoveToDay,
  taskRestore,
  taskRestoreMany,
  taskSpread,
  taskSimplify,
  taskAttach,
  taskDetach,
  taskAttachmentRemove,
];
