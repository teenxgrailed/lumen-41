import { NextRequest, NextResponse } from "next/server";

import { authenticateConnectorRequest } from "@/services/connectors/auth";
import { personDay } from "@/services/connectors/today";
import { whereShown } from "@/services/connectors/where-shown";
import { queueEasyStart } from "@/services/easy-start/queue";
import { getPage } from "@/services/pages/page-service";
import { checkStageLink } from "@/services/roadmap/stage-link";
import { scheduleAllTasksForUser } from "@/services/scheduling/TaskSchedulingService";
import { justTheDay } from "@/services/tasks/new-task-day";
import {
  checkBlocker,
  entrySchema,
  normalizeSubtasks,
  partsCreateData,
  subtaskListSchema,
  subtaskSelect,
} from "@/services/tasks/subtasks";
import {
  checkLabelsAndHours,
  parseRepeatRule,
} from "@/services/tasks/task-fields";
import {
  planPlacement,
  writeFrozenPlacement,
} from "@/services/tasks/task-placement";
import { WorkspaceRole } from "@prisma/client";

import { recordActivation } from "@/lib/activation-events";
import { workspaceDataScopeWhere } from "@/lib/auth/workspace-auth";
import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { DOC_ORIGIN, withOriginPageId } from "@/lib/needt3/origin-page";
import { iconOnCreate } from "@/lib/needt3/task-brand";
import { prisma } from "@/lib/prisma";
import { publishRealtimeEventSafe } from "@/lib/realtime/publish";
import { kindWhere } from "@/lib/tasks/open-task";

import {
  SchedulingEnergyLevel,
  SchedulingTaskPriority,
  TaskStatus,
} from "@/types/task";

const LOG_SOURCE = "connect-tasks";

/** Where the person sees the new task. The task is saved: never throws. */
async function shownAt(userId: string, task: Parameters<typeof whereShown>[0]) {
  try {
    const { timeZone } = await personDay(userId, newDate());
    return whereShown(task, timeZone, newDate());
  } catch {
    return undefined;
  }
}

const UNSCHEDULED_NOTE =
  "The task is created, but the scheduler could not run, so it may have no time yet. Do not create it again.";

function isEnergy(value: unknown): value is SchedulingEnergyLevel {
  return value === "LOW" || value === "MEDIUM" || value === "HIGH";
}

function isNoPriority(value: unknown) {
  return value === "NONE";
}

function isPriority(value: unknown): value is SchedulingTaskPriority {
  return (
    value === "LOW" ||
    value === "MEDIUM" ||
    value === "HIGH" ||
    value === "URGENT"
  );
}

export async function GET(request: NextRequest) {
  const auth = await authenticateConnectorRequest(
    request,
    WorkspaceRole.VIEWER
  );
  if ("response" in auth) return auth.response;
  const { userId, workspace } = auth;
  // `?originPageId=<page id>`: the tasks that came from one page.
  const originPageId = request.nextUrl.searchParams.get("originPageId");
  // Tasks by default; `?kind=idea` or `?kind=any` lists ideas (idea cards).
  const kind = request.nextUrl.searchParams.get("kind");

  const tasks = await prisma.task.findMany({
    where: {
      ...workspaceDataScopeWhere(workspace, userId),
      ...kindWhere(kind, userId),
      isArchived: false,
      trashedAt: null,
      ...(originPageId
        ? { originKind: DOC_ORIGIN, originId: originPageId }
        : {}),
    },
    orderBy: [{ scheduledStart: "asc" }, { createdAt: "desc" }],
    include: { scheduledBlocks: { orderBy: { chunkIndex: "asc" } } },
  });

  return NextResponse.json({
    generatedAt: new Date().toISOString(),
    tasks: tasks.map(withOriginPageId),
  });
}

export async function POST(request: NextRequest) {
  const auth = await authenticateConnectorRequest(
    request,
    WorkspaceRole.EDITOR
  );
  if ("response" in auth) return auth.response;
  const { userId, workspace } = auth;

  const body = (await request.json().catch(() => null)) ?? {};
  if (typeof body.title !== "string" || !body.title.trim()) {
    return NextResponse.json({ error: "title is required" }, { status: 400 });
  }

  const subtasks = subtaskListSchema.safeParse(body.subtasks ?? []);
  if (!subtasks.success) {
    return NextResponse.json(
      { error: "subtasks must be up to 30 titles of 1-160 characters" },
      { status: 400 }
    );
  }
  const entry =
    body.entry == null
      ? { success: true as const, data: null }
      : entrySchema.safeParse(body.entry);
  if (!entry.success) {
    return NextResponse.json(
      { error: "entry must be one short step of 1-160 characters" },
      { status: 400 }
    );
  }
  if (body.fullTime != null && typeof body.fullTime !== "boolean") {
    return NextResponse.json(
      { error: "fullTime must be true, false or null" },
      { status: 400 }
    );
  }
  const milestone = body.milestone;
  const roadmapOrder = body.roadmapOrder;
  if (milestone != null && typeof milestone !== "boolean") {
    return NextResponse.json(
      { error: "milestone must be true or false" },
      { status: 400 }
    );
  }
  if (
    roadmapOrder != null &&
    !(
      Number.isInteger(roadmapOrder) &&
      roadmapOrder >= 0 &&
      roadmapOrder <= 10_000
    )
  ) {
    return NextResponse.json(
      { error: "roadmapOrder must be a whole number from 0 to 10000" },
      { status: 400 }
    );
  }
  if (
    (milestone === true || roadmapOrder != null) &&
    typeof body.projectId !== "string"
  ) {
    return NextResponse.json(
      { error: "A stage belongs to a project: give projectId" },
      { status: 400 }
    );
  }
  if (body.projectId != null) {
    const project =
      typeof body.projectId === "string"
        ? await prisma.project.findFirst({
            where: {
              id: body.projectId,
              workspaceId: workspace.workspaceId,
              status: "active",
            },
            select: { id: true },
          })
        : null;
    if (!project) {
      return NextResponse.json(
        { error: "projectId is not an active project in this workspace" },
        { status: 400 }
      );
    }
  }
  const roadmapStageId = body.roadmapStageId;
  if (roadmapStageId != null && typeof roadmapStageId !== "string") {
    return NextResponse.json(
      { error: "roadmapStageId must be the id of a stage of the project" },
      { status: 400 }
    );
  }
  if (typeof roadmapStageId === "string") {
    const link = await checkStageLink({
      userId,
      workspace,
      before: { projectId: null, isMilestone: false, roadmapStageId: null },
      patch: {
        projectId: typeof body.projectId === "string" ? body.projectId : null,
        isMilestone: milestone === true,
        roadmapStageId,
      },
    });
    if (!link.ok) {
      return NextResponse.json({ error: link.error }, { status: 400 });
    }
  }
  if (body.goalId != null) {
    const goal =
      typeof body.goalId === "string"
        ? await prisma.goal.findFirst({
            where: {
              id: body.goalId,
              workspaceId: workspace.workspaceId,
              archivedAt: null,
            },
            select: { id: true },
          })
        : null;
    if (!goal) {
      return NextResponse.json(
        { error: "goalId is not a goal in this workspace" },
        { status: 400 }
      );
    }
  }
  if (body.originPageId != null) {
    const origin =
      typeof body.originPageId === "string"
        ? await getPage({ userId, workspace }, body.originPageId)
        : null;
    if (!origin) {
      return NextResponse.json(
        { error: "originPageId is not a page in this workspace" },
        { status: 400 }
      );
    }
  }
  if (body.dependsOnId != null) {
    const blocker =
      typeof body.dependsOnId === "string"
        ? await checkBlocker({ userId, workspace }, body.dependsOnId)
        : ({
            ok: false,
            status: 400,
            error: "dependsOnId must be a task id",
          } as const);
    if (!blocker.ok) {
      return NextResponse.json(
        { error: blocker.error },
        { status: blocker.status }
      );
    }
  }

  let recurrenceRule: string | null = null;
  if (body.recurrenceRule != null) {
    recurrenceRule = parseRepeatRule(body.recurrenceRule);
    if (!recurrenceRule) {
      return NextResponse.json(
        { error: "recurrenceRule must be an RRULE such as FREQ=WEEKLY" },
        { status: 400 }
      );
    }
  }
  const labelIds = body.labelIds ?? undefined;
  const scheduleId =
    typeof body.scheduleId === "string" && body.scheduleId
      ? body.scheduleId
      : undefined;
  const checked = await checkLabelsAndHours({
    userId,
    schedulingUserId: userId,
    tagIds: labelIds,
    scheduleId,
  });
  if (!checked.ok) {
    return NextResponse.json({ error: checked.error }, { status: 400 });
  }

  if (body.start != null && typeof body.start !== "string") {
    return NextResponse.json(
      { error: "start must be an ISO 8601 date-time" },
      { status: 400 }
    );
  }
  if (body.autoSchedule != null && typeof body.autoSchedule !== "boolean") {
    return NextResponse.json(
      { error: "autoSchedule must be true or false" },
      { status: 400 }
    );
  }
  const estimatedMinutes = Number.isFinite(Number(body.estimatedMinutes))
    ? Math.round(Number(body.estimatedMinutes))
    : undefined;
  // `start` places and pins it as a drop on the calendar does;
  // `autoSchedule: false` keeps the scheduler off it.
  const placement = await planPlacement({
    userId,
    schedulingUserId: userId,
    task: {
      scheduledStart: null,
      scheduledEnd: null,
      estimatedMinutes: estimatedMinutes ?? null,
      duration: null,
    },
    placement: {
      start: typeof body.start === "string" ? body.start : undefined,
      autoSchedule:
        typeof body.autoSchedule === "boolean" ? body.autoSchedule : undefined,
    },
  });
  if (placement && !placement.ok) {
    return NextResponse.json(
      { error: placement.error },
      { status: placement.status }
    );
  }
  const placed = placement?.data ?? {};
  const deadline = body.deadline ? new Date(body.deadline) : null;
  // The day to do it on, apart from any limit; nothing is planned before it.
  const day = body.dueDate ? new Date(body.dueDate) : null;
  if (day && Number.isNaN(day.getTime())) {
    return NextResponse.json(
      { error: "dueDate must be an ISO 8601 date" },
      { status: 400 }
    );
  }
  const dayOnly = await justTheDay({
    userId,
    workspace,
    decided: body.start != null || body.autoSchedule != null,
    dueDate: day ?? undefined,
    deadline,
    minutes: estimatedMinutes,
    noDay: milestone === true || typeof roadmapStageId === "string",
  });

  const task = await prisma.task.create({
    data: {
      userId,
      workspaceId: workspace.workspaceId,
      assigneeId: userId,
      title: body.title.trim(),
      // The icon the caller picked, else the brand the title names.
      icon: iconOnCreate(
        body.title.trim(),
        typeof body.icon === "string" ? body.icon.trim().slice(0, 32) : null
      ),
      description:
        typeof body.description === "string" ? body.description.trim() : null,
      status: TaskStatus.TODO,
      duration: estimatedMinutes,
      estimatedMinutes,
      deadline,
      // A deadline is also the due date; a placed task without one is due
      // on its placed day.
      ...(day && !body.start
        ? { dueDate: day, availableFrom: day }
        : { dueDate: deadline ?? placed.dueDate ?? day }),
      priorityLevel: isPriority(body.priorityLevel)
        ? body.priorityLevel
        : "MEDIUM",
      ...(isNoPriority(body.priorityLevel) ? { priority: "none" } : {}),
      scheduleId: scheduleId ?? null,
      ...(Array.isArray(labelIds) && labelIds.length
        ? { tags: { connect: labelIds.map((id: string) => ({ id })) } }
        : {}),
      energyRequired: isEnergy(body.energyRequired)
        ? body.energyRequired
        : "MEDIUM",
      contextTag:
        typeof body.contextTag === "string" ? body.contextTag.trim() : null,
      ...(typeof body.projectId === "string"
        ? { projectId: body.projectId }
        : {}),
      ...(typeof body.dependsOnId === "string"
        ? { dependsOnId: body.dependsOnId }
        : {}),
      ...(typeof body.goalId === "string" ? { goalId: body.goalId } : {}),
      ...(milestone === true ? { isMilestone: true } : {}),
      ...(typeof roadmapStageId === "string" ? { roadmapStageId } : {}),
      ...(typeof roadmapOrder === "number" ? { roadmapOrder } : {}),
      ...(typeof body.originPageId === "string"
        ? { originKind: DOC_ORIGIN, originId: body.originPageId }
        : {}),
      entry: entry.data,
      fullTime: typeof body.fullTime === "boolean" ? body.fullTime : null,
      parts: partsCreateData(normalizeSubtasks(subtasks.data)),
      isAutoScheduled: placed.isAutoScheduled ?? true,
      autoScheduled: placed.autoScheduled ?? true,
      scheduleLocked: placed.scheduleLocked ?? false,
      scheduledStart: placed.scheduledStart,
      scheduledEnd: placed.scheduledEnd,
      ...dayOnly,
      isFrozen: false,
      isRecurring: recurrenceRule !== null,
      recurrenceRule,
      activities: {
        create: {
          workspaceId: workspace.workspaceId,
          actorId: userId,
          action: "CREATED",
        },
      },
    },
  });
  recordActivation("task_created", userId, { source: "api" });
  await queueEasyStart(task);

  if (placement?.ok && placement.frozen) {
    await writeFrozenPlacement({
      taskId: task.id,
      userId,
      ...placement.frozen,
    });
  }

  // The task is saved by now: an error here would make an AI client try again
  // and create it twice.
  let unscheduled = false;
  try {
    await scheduleAllTasksForUser(userId, {
      workspaceId:
        workspace.dataScope.mode === "workspace"
          ? workspace.workspaceId
          : undefined,
    });
  } catch (error) {
    unscheduled = true;
    logger.error(
      "Task created, but the scheduler run after it failed",
      {
        taskId: task.id,
        error: error instanceof Error ? error.message : String(error),
      },
      LOG_SOURCE
    );
  }

  const scheduledTask = await prisma.task.findFirst({
    where: { id: task.id, ...workspaceDataScopeWhere(workspace, userId) },
    include: {
      scheduledBlocks: { orderBy: { chunkIndex: "asc" } },
      parts: { orderBy: { position: "asc" }, select: subtaskSelect },
    },
  });

  await publishRealtimeEventSafe(userId, "tasks-updated");
  return NextResponse.json(
    {
      ...withOriginPageId(scheduledTask || task),
      where: await shownAt(userId, scheduledTask || task),
      ...(unscheduled ? { note: UNSCHEDULED_NOTE } : {}),
    },
    { status: 201 }
  );
}
