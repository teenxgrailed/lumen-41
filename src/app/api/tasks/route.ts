import { NextRequest, NextResponse } from "next/server";

import { queueEasyStart } from "@/services/easy-start/queue";
import { checkStageLink } from "@/services/roadmap/stage-link";
import { hasForeignTagIds } from "@/services/tasks/labels";
import { justTheDay } from "@/services/tasks/new-task-day";
import { partsWaitsInclude } from "@/services/tasks/parts-waits";
import {
  isForeignDependency,
  parseTaskCreate,
} from "@/services/tasks/task-input";
import { WorkspaceRole } from "@prisma/client";
import { RRule } from "rrule";

import { recordActivation } from "@/lib/activation-events";
import { authenticateRequest } from "@/lib/auth/api-auth";
import { workspaceDataScopeWhere } from "@/lib/auth/workspace-auth";
import { newDate } from "@/lib/date-utils";
import { getPlan } from "@/lib/entitlements";
import { isTaskPlacementBlocked } from "@/lib/flexible-hours-guard-server";
import { logger } from "@/lib/logger";
import {
  expandEntryDone,
  parseV3Fields,
  taskV3FieldsSchema,
} from "@/lib/needt3/api-fields";
import {
  DOC_ORIGIN,
  expandOriginPage,
  withOriginPageId,
} from "@/lib/needt3/origin-page";
import { originPageRefusal } from "@/lib/needt3/origin-page-access";
import { iconOnCreate } from "@/lib/needt3/task-brand";
import { prisma } from "@/lib/prisma";
import { activeProjectTaskWhere } from "@/lib/projects/archive";
import { enqueueReschedule } from "@/lib/queue/enqueue";
import { schedulePushTaskBlock } from "@/lib/task-block-push";
import { defaultTaskReminderRows } from "@/lib/task-default-reminders";
import { sanitizeTaskDescriptionForStorage } from "@/lib/task-description-format";
import {
  ChangeType,
  TaskChangeTracker,
} from "@/lib/task-sync/task-change-tracker";
import { kindWhere } from "@/lib/tasks/open-task";
import { normalizeRecurrenceRule } from "@/lib/utils/normalize-recurrence-rules";

import { EnergyLevel, TaskStatus, TimePreference } from "@/types/task";

const LOG_SOURCE = "tasks-route";

async function isWorkspaceAssignee(workspaceId: string, assigneeId: string) {
  return Boolean(
    await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: assigneeId } },
      select: { id: true },
    })
  );
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request, LOG_SOURCE);
    if ("response" in auth) {
      return auth.response;
    }

    const userId = auth.userId;

    const { searchParams } = new URL(request.url);
    const status = searchParams.getAll("status") as TaskStatus[];
    const tagIds = searchParams.getAll("tagIds");
    const energyLevel = searchParams.getAll("energyLevel") as EnergyLevel[];
    const timePreference = searchParams.getAll(
      "timePreference"
    ) as TimePreference[];
    const search = searchParams.get("search");
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const taskStartDate = searchParams.get("taskStartDate");
    const hideUpcomingTasks = searchParams.get("hideUpcomingTasks") === "true";
    const archived = searchParams.get("archived") === "true";
    // Tasks that came from one page: `?originPageId=<page id>`.
    const originPageId = searchParams.get("originPageId");

    // Tasks by default: an idea (idea cards) is listed only when asked for,
    // `?kind=idea` or `?kind=any`, so a client that does nothing never sees one.
    const kind = searchParams.get("kind");
    const now = newDate();
    const tasks = await prisma.task.findMany({
      where: {
        ...workspaceDataScopeWhere(auth.workspace, userId),
        ...kindWhere(kind, userId),
        isArchived: archived,
        ...(originPageId && { originKind: DOC_ORIGIN, originId: originPageId }),
        ...(!archived && { AND: [activeProjectTaskWhere] }),
        ...(status.length > 0 && { status: { in: status } }),
        ...(energyLevel.length > 0 && { energyLevel: { in: energyLevel } }),
        ...(timePreference.length > 0 && {
          preferredTime: { in: timePreference },
        }),
        ...(tagIds.length > 0 && { tags: { some: { id: { in: tagIds } } } }),
        ...(search && {
          OR: [
            { title: { contains: search } },
            { description: { contains: search } },
          ],
        }),
        ...(startDate &&
          endDate && {
            dueDate: {
              gte: newDate(startDate),
              lte: newDate(endDate),
            },
          }),
        ...(taskStartDate && {
          startDate: {
            gte: newDate(taskStartDate),
          },
        }),
        ...(hideUpcomingTasks && {
          OR: [{ startDate: null }, { startDate: { lte: now } }],
        }),
      },
      include: {
        tags: true,
        project: true,
        scheduledBlocks: { orderBy: { chunkIndex: "asc" } },
        ...partsWaitsInclude,
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return NextResponse.json(tasks.map(withOriginPageId));
  } catch (error) {
    logger.error(
      "Error fetching tasks:",
      {
        error: error instanceof Error ? error.message : String(error),
      },
      LOG_SOURCE
    );
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request, LOG_SOURCE, {
      requiredRole: WorkspaceRole.EDITOR,
    });
    if ("response" in auth) {
      return auth.response;
    }

    const userId = auth.userId;

    // Only the columns a client may write get past this; the body is never
    // spread into Prisma as it came (see services/tasks/task-input.ts).
    const body: unknown = await request.json().catch(() => null);
    const input = parseTaskCreate(body);
    if (!input.ok) return new NextResponse(input.error, { status: 400 });
    const v3 = parseV3Fields(taskV3FieldsSchema, body);
    if (!v3.ok) return new NextResponse(v3.error, { status: 400 });
    const {
      tagIds,
      recurrenceRule,
      scheduleId,
      assigneeId: requestedAssigneeId,
      ...columns
    } = input.data;
    const taskData = {
      ...columns,
      ...expandOriginPage(expandEntryDone(v3.data)),
    };
    if (v3.data.originPageId) {
      const refusal = await originPageRefusal(auth, v3.data.originPageId);
      if (refusal) return refusal;
    }
    const workspaceId = auth.workspace?.workspaceId;
    const assigneeId =
      requestedAssigneeId === undefined ? userId : requestedAssigneeId;
    if (
      assigneeId !== null &&
      (typeof assigneeId !== "string" ||
        !workspaceId ||
        (assigneeId !== userId &&
          !(await isWorkspaceAssignee(workspaceId, assigneeId))))
    ) {
      return new NextResponse("Invalid workspace assignee", { status: 400 });
    }
    if (await hasForeignTagIds(userId, tagIds)) {
      return new NextResponse("Invalid label", { status: 400 });
    }
    if (
      taskData.projectId &&
      (!workspaceId ||
        !(await prisma.project.findFirst({
          where: { id: taskData.projectId, workspaceId, status: "active" },
          select: { id: true },
        })))
    ) {
      return new NextResponse("Invalid workspace project", { status: 400 });
    }
    if (
      taskData.dependsOnId &&
      (await isForeignDependency({
        userId,
        workspace: auth.workspace,
        dependsOnId: taskData.dependsOnId,
      }))
    ) {
      return new NextResponse("Invalid dependency", { status: 400 });
    }
    // A step of a stage: the stage must be a milestone of this project.
    const stageLink = await checkStageLink({
      userId,
      workspace: auth.workspace,
      before: { projectId: null, isMilestone: false, roadmapStageId: null },
      patch: {
        projectId: taskData.projectId,
        isMilestone: taskData.isMilestone,
        roadmapStageId: taskData.roadmapStageId,
      },
    });
    if (!stageLink.ok) {
      return new NextResponse(stageLink.error, { status: 400 });
    }
    if (
      assigneeId === null &&
      (taskData.scheduledStart || taskData.scheduledEnd)
    ) {
      return new NextResponse("Assign the task before scheduling it", {
        status: 400,
      });
    }
    const description = sanitizeTaskDescriptionForStorage(taskData.description);
    const schedulingUserId = assigneeId ?? userId;
    if (scheduleId) {
      const schedule = await prisma.workSchedule.findFirst({
        where: { id: scheduleId, userId: schedulingUserId },
        select: { id: true },
      });
      if (!schedule) {
        return new NextResponse("Invalid work schedule", { status: 400 });
      }
    }

    if (taskData.scheduledStart && taskData.scheduledEnd) {
      const blocked = await isTaskPlacementBlocked(
        schedulingUserId,
        newDate(taskData.scheduledStart),
        newDate(taskData.scheduledEnd)
      );
      if (blocked) {
        return new NextResponse("This time is blocked out", { status: 400 });
      }
    }

    // Normalize and validate recurrence rule if provided
    const standardizedRecurrenceRule = recurrenceRule
      ? normalizeRecurrenceRule(recurrenceRule)
      : undefined;

    if (standardizedRecurrenceRule) {
      try {
        // Attempt to parse the standardized RRule string to validate it
        RRule.fromString(standardizedRecurrenceRule);
      } catch (error) {
        logger.error(
          "Error parsing recurrence rule:",
          {
            error: error instanceof Error ? error.message : String(error),
          },
          LOG_SOURCE
        );
        return new NextResponse("Invalid recurrence rule", { status: 400 });
      }
    }

    // Find the project's task mapping if it exists
    let mappingId = null;
    if (taskData.projectId) {
      const mapping = await prisma.taskListMapping.findFirst({
        where: {
          projectId: taskData.projectId,
        },
      });
      if (mapping) {
        mappingId = mapping.id;
      }
    }

    // "Just the day": what the app filled in itself is not the person's choice.
    const said = body as {
      autoByDefault?: unknown;
      dayByDefault?: unknown;
    } | null;
    const dayOnly = await justTheDay({
      userId: schedulingUserId,
      workspace: auth.workspace,
      decided: Boolean(
        taskData.scheduledStart ||
          taskData.scheduleLocked ||
          taskData.autoScheduled !== undefined ||
          (taskData.isAutoScheduled !== undefined &&
            said?.autoByDefault !== true) ||
          taskData.status === TaskStatus.COMPLETED
      ),
      dueDate: taskData.dueDate,
      dayByDefault: said?.dayByDefault === true,
      deadline: taskData.deadline,
      minutes: taskData.estimatedMinutes ?? taskData.duration,
      noDay: Boolean(taskData.isMilestone || taskData.roadmapStageId),
    });

    const task = await prisma.task.create({
      data: {
        ...taskData,
        ...dayOnly,
        // The icon the caller picked, else the brand the title names.
        icon: iconOnCreate(taskData.title, taskData.icon),
        // Task.status has no database default; a caller that names none (the
        // v3 composer, the public API) gets an open task, not a 500.
        status:
          typeof taskData.status === "string" && taskData.status
            ? taskData.status
            : TaskStatus.TODO,
        description,
        // Associate the task with the current user
        userId,
        ...(workspaceId && { workspaceId }),
        assigneeId,
        scheduleId: scheduleId || null,
        isRecurring: !!recurrenceRule,
        recurrenceRule: standardizedRecurrenceRule,
        ...(tagIds && {
          tags: {
            connect: tagIds.map((id: string) => ({ id })),
          },
        }),
        ...(workspaceId && {
          activities: {
            create: {
              workspaceId,
              actorId: userId,
              action: "CREATED",
            },
          },
        }),
      },
      include: {
        tags: true,
        project: true,
        scheduledBlocks: { orderBy: { chunkIndex: "asc" } },
      },
    });
    recordActivation("task_created", userId, { source: "app" });
    await queueEasyStart(task);

    // The app creates tasks with `defaultReminders: false`: its reminders and
    // priority are the person's choice. Other clients keep the defaults.
    const wantsDefaults =
      !body ||
      typeof body !== "object" ||
      (body as { defaultReminders?: unknown }).defaultReminders !== false;
    if (wantsDefaults) {
      const plan = await getPlan(userId);
      await prisma.taskReminder.createMany({
        data: defaultTaskReminderRows(plan, task, schedulingUserId),
        skipDuplicates: true,
      });
    }

    // Track the creation for sync purposes if the task is in a mapped project
    if (mappingId) {
      const changeTracker = new TaskChangeTracker();
      await changeTracker.trackChange(
        task.id,
        "CREATE" as ChangeType,
        userId,
        { task },
        undefined, // providerId will be determined later during sync
        mappingId
      );

      logger.info(
        `Tracked CREATE change for task ${task.id} in mapping ${mappingId}`,
        {
          taskId: task.id,
          mappingId,
        },
        LOG_SOURCE
      );
    }

    // Schedule calendar block push if task has scheduled times
    if (task.scheduledStart && task.scheduledEnd) {
      schedulePushTaskBlock(schedulingUserId, task.id);
    }

    // Needt's to place, and nothing else would start a run for it. The worker
    // tells the open screens once it has a time.
    if (task.isAutoScheduled && !task.scheduledStart && assigneeId)
      void enqueueReschedule(schedulingUserId).catch((error: unknown) =>
        logger.warn(
          "Could not start planning for a new task",
          { error: error instanceof Error ? error.message : String(error) },
          LOG_SOURCE
        )
      );

    return NextResponse.json(withOriginPageId(task));
  } catch (error) {
    logger.error(
      "Error creating task:",
      {
        error: error instanceof Error ? error.message : String(error),
      },
      LOG_SOURCE
    );
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}
