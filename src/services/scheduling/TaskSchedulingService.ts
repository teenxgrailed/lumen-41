import { getLearnedDurationRatio } from "@/services/ai/memory";
import { loadPlannedFocusHorizon } from "@/services/day-focus";
import { guardActiveDayPlans } from "@/services/day-plan/scheduler-guard";
import { placedLater } from "@/services/easy-start/moves";
import { personalBusyBlocks } from "@/services/personal-time/service";
import {
  blockingEventWhere,
  pushedBlockExternalIds,
  resolveBusyFeedIds,
} from "@/services/scheduling/busy-feeds";
import { NOT_IN_SOMEDAY } from "@/services/scheduling/candidates";
import { chosenDay } from "@/services/scheduling/day-floor";
import { selectTasksWithinAutoScheduleLimit } from "@/services/scheduling/entitlement-selection";
import { AutoScheduleSettingsMissingError } from "@/services/scheduling/errors";
import {
  heldBusyBlocks,
  heldTasksSelect,
  heldTasksWhere,
} from "@/services/scheduling/held-busy";
import { loadSchedulingChronotype } from "@/services/scheduling/load-chronotype";
import { wholeDayOfHints } from "@/services/scheduling/part-of-day-hint";
import { startTrail } from "@/services/scheduling/replan-trail";
import { withUserScheduleLock } from "@/services/scheduling/user-schedule-lock";
import { tasksInCycles } from "@/services/tasks/dependency-cycles";
import { getCalibrationContext } from "@/services/time-tracking/calibration";

import { addCalendarDays, formatInTimeZone } from "@/lib/date-utils";
import { canAutoScheduleMore } from "@/lib/entitlements";
import { normalizeUserTimeZone } from "@/lib/habit-completion-date";
import { logger } from "@/lib/logger";
import { HABIT_TASK_SOURCE, SETUP_TASK_SOURCE } from "@/lib/plan-limits";
import { prisma } from "@/lib/prisma";
import { activeProjectTaskWhere } from "@/lib/projects/archive";
import { deriveProjectBlockerDependencies } from "@/lib/projects/blockers";
import { openTaskWhere } from "@/lib/tasks/open-task";

import { ProjectStatus } from "@/types/project";
import {
  EnergyLevel,
  Priority,
  SchedulingEnergyLevel,
  SchedulingTaskPriority,
  TaskStatus,
  TaskWithRelations,
  TimePreference,
} from "@/types/task";

import {
  CalendarBusyBlock,
  SchedulableTask,
  ScheduleResult,
  SchedulingPreferences,
  getWorkWindows,
  scheduleTasks,
} from "./engine";

const LOG_SOURCE = "TaskSchedulingService";
const DEFAULT_HORIZON_DAYS = 21;
const DEFAULT_WORK_HOURS: SchedulingPreferences["workHours"] = {
  "1": { start: "09:00", end: "17:00" },
  "2": { start: "09:00", end: "17:00" },
  "3": { start: "09:00", end: "17:00" },
  "4": { start: "09:00", end: "17:00" },
  "5": { start: "09:00", end: "17:00" },
};

type DbTaskWithRelations = {
  source: string | null;
  blockEventId?: string | null;
  habitId: string | null;
  id: string;
  title: string;
  assigneeId: string | null;
  description: string | null;
  status: string;
  dueDate: Date | null;
  startDate: Date | null;
  duration: number | null;
  priority: string | null;
  energyLevel: string | null;
  preferredTime: string | null;
  energyRequired: SchedulingEnergyLevel;
  estimatedMinutes: number | null;
  estLikely: number | null;
  minChunkMinutes: number | null;
  maxChunkMinutes: number | null;
  deadline: Date | null;
  hardDeadline: boolean;
  priorityLevel: SchedulingTaskPriority;
  contextTag: string | null;
  isFrozen: boolean;
  dependsOnId: string | null;
  dependsOn?: {
    status: string;
  } | null;
  blockedByDependencies?: {
    blockerTaskId: string;
    blocker: {
      status: string;
    };
  }[];
  projectBlockersTargeted?: {
    id: string;
    blockerTask: { status: string } | null;
  }[];
  stage?: {
    blockers: {
      id: string;
      blockerTask: { status: string } | null;
    }[];
  } | null;
  autoScheduled: boolean;
  scheduledBlocks?: {
    id: string;
    taskId: string;
    userId: string | null;
    start: Date;
    end: Date;
    chunkIndex: number;
    chunkCount: number;
    isFrozen: boolean;
  }[];
  projectId: string | null;
  isSample?: boolean;
  createdAt: Date;
  updatedAt: Date;
  recurrenceRule: string | null;
  lastCompletedDate: Date | null;
  completedAt: Date | null;
  isRecurring: boolean;
  isAutoScheduled: boolean;
  scheduledStart: Date | null;
  scheduledEnd: Date | null;
  scheduleId: string | null;
  noSlot?: boolean;
  scheduleScore: number | null;
  placedEstimate?: number | null;
  lastScheduled: Date | null;
  scheduleLocked: boolean;
  availableFrom: Date | null;
  postponedUntil: Date | null;
  isArchived: boolean;
  archivedAt: Date | null;
  userId: string | null;
  tags: {
    id: string;
    name: string;
    color: string | null;
    userId: string | null;
  }[];
  project: {
    id: string;
    name: string;
    description: string | null;
    color: string | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
    userId: string | null;
  } | null;
};

function parseWorkDays(value: string | null | undefined): number[] {
  if (!value) {
    return [1, 2, 3, 4, 5];
  }

  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is number =>
            Number.isInteger(item) && item >= 0 && item <= 6
        )
      : [1, 2, 3, 4, 5];
  } catch {
    return [1, 2, 3, 4, 5];
  }
}

function toTime(hour: number): string {
  return `${hour.toString().padStart(2, "0")}:00`;
}

function addDays(date: Date, days: number): Date {
  return addCalendarDays(date, days);
}

function convertDbTaskToTaskWithRelations(
  dbTask: DbTaskWithRelations
): TaskWithRelations {
  return {
    ...dbTask,
    status: dbTask.status as TaskStatus,
    priority: dbTask.priority as Priority | null,
    energyLevel: dbTask.energyLevel as EnergyLevel | null,
    preferredTime: dbTask.preferredTime as TimePreference | null,
    tags: dbTask.tags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      color: tag.color || undefined,
    })),
    project: dbTask.project
      ? {
          ...dbTask.project,
          status: dbTask.project.status as ProjectStatus,
        }
      : null,
  };
}

/** The person's estimate of a row, as the engine reads it. */
function estimateOf(task: DbTaskWithRelations): number {
  return task.estLikely ?? task.estimatedMinutes ?? task.duration ?? 30;
}

/** The blocks the row holds; the row's own times when the blocks disagree. */
function placedSpans(task: DbTaskWithRelations) {
  const { scheduledStart, scheduledEnd } = task;
  if (!scheduledStart || !scheduledEnd) return [];
  const blocks = [...(task.scheduledBlocks ?? [])].sort(
    (a, b) => a.start.getTime() - b.start.getTime()
  );
  return blocks[0]?.start.getTime() === scheduledStart.getTime()
    ? blocks.map(({ start, end, chunkIndex, chunkCount }) => ({
        start,
        end,
        chunkIndex,
        chunkCount,
      }))
    : [
        {
          start: scheduledStart,
          end: scheduledEnd,
          chunkIndex: 0,
          chunkCount: 1,
        },
      ];
}

/** The limit a task has beside the day chosen for it; a repeat and a habit have none. */
function limitBesideDay(task: DbTaskWithRelations): Date | null {
  if (task.habitId || (task.isRecurring && task.recurrenceRule)) return null;
  return task.deadline ?? (task.hardDeadline ? task.dueDate : null);
}

function toSchedulableTask(
  task: DbTaskWithRelations,
  timeZone: string
): SchedulableTask {
  const onDay = chosenDay(task, timeZone);
  const availabilityDates = [
    task.availableFrom,
    task.startDate,
    task.postponedUntil,
  ].filter((value): value is Date => value !== null);
  const projectBlockers = deriveProjectBlockerDependencies([
    ...(task.projectBlockersTargeted ?? []),
    ...(task.stage?.blockers ?? []),
  ]);
  return {
    id: task.id,
    title: task.title,
    assigneeId: task.assigneeId,
    status: task.status,
    createdAt: task.createdAt,
    estimatedMinutes: task.estLikely ?? task.estimatedMinutes,
    durationMinutes: task.duration,
    minChunkMinutes: task.minChunkMinutes,
    maxChunkMinutes: task.maxChunkMinutes,
    // A series row's date is its current occurrence: the deadline it was
    // created with is stale after the first completion and would flag it as
    // at risk for ever.
    deadline: onDay
      ? limitBesideDay(task)
      : task.isRecurring && task.recurrenceRule && task.dueDate
        ? task.dueDate
        : (task.deadline ?? task.dueDate),
    hardDeadline: task.hardDeadline,
    chosenDay: onDay,
    availableFrom:
      availabilityDates.length > 0
        ? availabilityDates.reduce((latest, value) =>
            value > latest ? value : latest
          )
        : null,
    priority: task.priorityLevel,
    energyRequired: task.energyRequired,
    contextTag: task.contextTag,
    projectId: task.projectId,
    isFrozen: task.isFrozen || task.scheduleLocked,
    dependsOnId: task.dependsOnId,
    dependencyIds: [
      ...(task.blockedByDependencies?.map(
        (dependency) => dependency.blockerTaskId
      ) ?? []),
      ...projectBlockers.dependencyIds,
    ],
    completedDependencyIds: [
      ...(task.blockedByDependencies
        ?.filter(
          (dependency) => dependency.blocker.status === TaskStatus.COMPLETED
        )
        .map((dependency) => dependency.blockerTaskId) ?? []),
      ...(task.dependsOnId && task.dependsOn?.status === TaskStatus.COMPLETED
        ? [task.dependsOnId]
        : []),
      ...projectBlockers.completedDependencyIds,
    ],
    autoScheduled: task.autoScheduled || task.isAutoScheduled,
    scheduledStart: task.scheduledStart,
    scheduledEnd: task.scheduledEnd,
    scheduleId: task.scheduleId,
    isRecurring: task.isRecurring,
    recurrenceRule: task.recurrenceRule,
  };
}

function buildPreferences(
  smartPrefs: {
    workHours: unknown;
    bufferMinutes: number;
    maxDeepWorkPerDay: number;
    minBreakMinutes: number;
    autoRescheduleOnMiss: boolean;
    enableBodyDoubling: boolean;
    enableTaskBatching: boolean;
    hardStopTime: string;
    bufferMultiplier: number;
  } | null,
  legacySettings: {
    workDays: string;
    workHourStart: number;
    workHourEnd: number;
    bufferMinutes: number;
  }
): SchedulingPreferences {
  if (smartPrefs) {
    return {
      workHours:
        smartPrefs.workHours &&
        typeof smartPrefs.workHours === "object" &&
        !Array.isArray(smartPrefs.workHours)
          ? (smartPrefs.workHours as SchedulingPreferences["workHours"])
          : DEFAULT_WORK_HOURS,
      bufferMinutes: smartPrefs.bufferMinutes,
      maxDeepWorkPerDay: smartPrefs.maxDeepWorkPerDay,
      minBreakMinutes: smartPrefs.minBreakMinutes,
      autoRescheduleOnMiss: smartPrefs.autoRescheduleOnMiss,
      enableBodyDoubling: smartPrefs.enableBodyDoubling,
      enableTaskBatching: smartPrefs.enableTaskBatching,
      hardStopTime: smartPrefs.hardStopTime,
      bufferMultiplier: smartPrefs.bufferMultiplier,
    };
  }

  return {
    workHours: Object.fromEntries(
      parseWorkDays(legacySettings.workDays).map((day) => [
        String(day),
        {
          start: toTime(legacySettings.workHourStart),
          end: toTime(legacySettings.workHourEnd),
        },
      ])
    ),
    bufferMinutes: legacySettings.bufferMinutes,
    maxDeepWorkPerDay: 180,
    minBreakMinutes: Math.min(15, legacySettings.bufferMinutes),
    autoRescheduleOnMiss: true,
    enableBodyDoubling: false,
    enableTaskBatching: true,
    hardStopTime: toTime(legacySettings.workHourEnd),
    bufferMultiplier: 1.3,
  };
}

function summarizeSchedule(result: ScheduleResult) {
  return {
    blocks: result.blocks.length,
    frozenBlocks: result.frozenBlocks.length,
    unscheduled: result.unscheduled.length,
    atRisk: result.atRisk?.length ?? 0,
  };
}

/**
 * Plans and writes the person's schedule. Runs for one person never overlap
 * (see `withUserScheduleLock`), so a second run sees the first one's blocks
 * instead of racing it for the same slots.
 */
export function scheduleAllTasksForUserDetailed(
  userId: string,
  options: { workspaceId?: string; keepPlaced?: boolean } = {}
): Promise<{ tasks: TaskWithRelations[]; scheduleResult: ScheduleResult }> {
  return withUserScheduleLock(userId, () =>
    scheduleAllTasksForUserLocked(userId, options)
  );
}

/** What one run would do, before anything is written. */
export interface SchedulePlan {
  now: Date;
  timeZone: string;
  /** Tasks the run may move. */
  movableIds: string[];
  /** Tasks the plan's limit cuts: they lose the time they have. */
  cutIds: string[];
  /** With `keepPlaced`: tasks left where they are. */
  keptIds?: string[];
  result: ScheduleResult;
  /** The person's working windows on the day of `date`, by the plan's hours. */
  windowsOn?: (date: Date) => Array<{ start: Date; end: Date }>;
}

/** What a run that was never written would have left behind. */
export interface AssumedRun {
  movableIds: string[];
  cutIds: string[];
  blocks: ScheduleResult["blocks"];
  /** When that run wrote: it counts against the month's limit. */
  at: Date;
}

export interface PlanOptions {
  workspaceId?: string;
  /**
   * A run the person did not ask for: future places that still hold stay
   * (engine `keepPlaced`). "Plan my day" and schedule-all pressed by hand do
   * not set it.
   */
  keepPlaced?: boolean;
  /** Plan as of this moment instead of the clock. Previews only. */
  now?: Date;
  /** Plan as if this run had been written. Previews only. */
  assume?: AssumedRun;
}

/** The task rows as `scheduleAllTasksForUser` would have left them. */
function asWritten(
  tasks: DbTaskWithRelations[],
  run: AssumedRun
): DbTaskWithRelations[] {
  const touched = new Set([...run.movableIds, ...run.cutIds]);
  return tasks.map((task) => {
    if (!touched.has(task.id)) return task;
    const blocks = run.blocks
      .filter((block) => block.taskId === task.id)
      .sort((a, b) => a.start.getTime() - b.start.getTime());
    const first = blocks[0];
    return {
      ...task,
      scheduledStart: first?.start ?? null,
      scheduledEnd: first?.end ?? null,
      placedEstimate: first ? estimateOf(task) : task.placedEstimate,
      lastScheduled: first ? run.at : task.lastScheduled,
      scheduledBlocks: blocks.map((block) => ({
        ...block,
        id: `assumed:${task.id}:${block.chunkIndex}`,
        userId: task.assigneeId,
      })),
    };
  });
}

/**
 * How many more of the month's auto-scheduled tasks `run` would have used up:
 * the ones it places that `canAutoScheduleMore` did not count before it.
 */
function usedBy(tasks: DbTaskWithRelations[], run: AssumedRun): number {
  const movable = new Set(run.movableIds);
  const placed = new Set(
    run.blocks.map((block) => block.taskId).filter((id) => movable.has(id))
  );
  const month = run.at.toISOString().slice(0, 7);
  return tasks.filter(
    (task) =>
      placed.has(task.id) &&
      task.source !== SETUP_TASK_SOURCE &&
      task.source !== HABIT_TASK_SOURCE &&
      !task.isSample &&
      task.lastScheduled?.toISOString().slice(0, 7) !== month
  ).length;
}

/**
 * Everything a run reads and decides, writing nothing. The run itself and every
 * preview of it go through here, so what is shown is what would be done.
 */
async function computePlan(userId: string, options: PlanOptions) {
  const legacySettings = await prisma.autoScheduleSettings.findUnique({
    where: { userId },
  });

  if (!legacySettings) {
    throw new AutoScheduleSettingsMissingError();
  }

  // Hours and days are wall-clock in the person's zone; the server runs UTC.
  const userSettings = await prisma.userSettings.findUnique({
    where: { userId },
    select: { timeZone: true },
  });
  const timeZone = normalizeUserTimeZone(userSettings?.timeZone);
  const [smartPrefs, workSchedules, flexibleHoursOverrides] = await Promise.all(
    [
      prisma.schedulingPreferences.findUnique({ where: { userId } }),
      prisma.workSchedule.findMany({
        where: { userId },
        include: {
          windows: {
            orderBy: [{ dayOfWeek: "asc" }, { sortOrder: "asc" }],
          },
        },
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      }),
      prisma.flexibleHoursOverride.findMany({
        where: {
          userId,
          date: {
            // The column is a date: today in the person's zone, as UTC midnight.
            gte: new Date(
              `${formatInTimeZone(options.now ?? new Date(), timeZone, "yyyy-MM-dd")}T00:00:00.000Z`
            ),
            lt: addDays(options.now ?? new Date(), DEFAULT_HORIZON_DAYS + 1),
          },
        },
        orderBy: [{ date: "asc" }, { createdAt: "asc" }],
      }),
    ]
  );
  const calibration = await getCalibrationContext(userId);
  // Null unless the person turned "Let Needt learn about me" on.
  const learnedRatio = await getLearnedDurationRatio(
    userId,
    options.workspaceId
  );
  const now = options.now ?? new Date();
  const busyFeedIds = await resolveBusyFeedIds(
    userId,
    legacySettings.excludedCalendars
  );
  // An event that echoes a task block we pushed to a calendar is not busy
  // time: the task owns that slot.
  const pushedBlockIds = await pushedBlockExternalIds(userId);
  const busyEventRows = await prisma.calendarEvent.findMany({
    where: {
      archivedAt: null,
      // All-day events (holidays, working locations) describe the day, not busy time.
      allDay: false,
      ...blockingEventWhere,
      feedId: { in: busyFeedIds },
      feed: { userId, enabled: true },
      start: { lt: addDays(now, DEFAULT_HORIZON_DAYS) },
      end: { gt: now },
      OR: [
        { description: null },
        { NOT: { description: { startsWith: "[NEEDT_DAY_BLOCK]" } } },
      ],
    },
    select: { id: true, start: true, end: true, externalEventId: true },
  });
  const busyEvents = busyEventRows.filter(
    (event) =>
      !event.externalEventId || !pushedBlockIds.has(event.externalEventId)
  );

  const personalBusy: CalendarBusyBlock[] = await personalBusyBlocks(
    userId,
    now,
    addDays(now, DEFAULT_HORIZON_DAYS)
  );

  let dbTasks = (await prisma.task.findMany({
    where: {
      ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
      ...openTaskWhere(),
      OR: [{ isAutoScheduled: true }, { autoScheduled: true }],
      ...NOT_IN_SOMEDAY,
      status: {
        not: {
          in: [TaskStatus.COMPLETED, TaskStatus.IN_PROGRESS],
        },
      },
      assigneeId: userId,
      isArchived: false,
      trashedAt: null,
      AND: [activeProjectTaskWhere],
    },
    include: {
      project: true,
      tags: true,
      scheduledBlocks: { orderBy: { chunkIndex: "asc" } },
      dependsOn: { select: { status: true } },
      blockedByDependencies: {
        where: { removedAt: null },
        include: {
          blocker: { select: { status: true } },
        },
      },
      projectBlockersTargeted: {
        where: { resolvedAt: null },
        select: {
          id: true,
          blockerTask: { select: { status: true } },
        },
      },
      stage: {
        select: {
          blockers: {
            where: { resolvedAt: null },
            select: {
              id: true,
              blockerTask: { select: { status: true } },
            },
          },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  })) as DbTaskWithRelations[];
  let entitlement = await canAutoScheduleMore(userId);
  if (options.assume) {
    if (entitlement.remaining !== null) {
      entitlement = {
        ...entitlement,
        remaining: Math.max(
          0,
          entitlement.remaining - usedBy(dbTasks, options.assume)
        ),
      };
    }
    dbTasks = asWritten(dbTasks, options.assume);
  }
  const allAutoTasks = dbTasks;
  // What the setup made and the days habits hold are planned beside the limit,
  // as they are counted.
  const besideLimit = (t: DbTaskWithRelations) =>
    t.source === SETUP_TASK_SOURCE || t.source === HABIT_TASK_SOURCE;
  dbTasks = [
    ...dbTasks.filter(besideLimit),
    ...selectTasksWithinAutoScheduleLimit(
      dbTasks.filter((t) => !besideLimit(t)),
      entitlement,
      (task) =>
        task.scheduledStart !== null || Boolean(task.scheduledBlocks?.length)
    ),
  ];

  // The limit is real: a task it cut loses its slot instead of keeping time
  // the plan does not honour (pinned and locked ones keep theirs).
  const selectedIds = new Set(dbTasks.map((task) => task.id));
  const cutIds = allAutoTasks
    .filter(
      (task) =>
        !selectedIds.has(task.id) &&
        !task.scheduleLocked &&
        !task.isFrozen &&
        (task.scheduledStart !== null || Boolean(task.scheduledBlocks?.length))
    )
    .map((task) => task.id);
  // What holds time outside this run is busy time: a task pinned by hand,
  // made with a start through MCP or dragged, and an auto-scheduled task
  // that is not in the run (in progress, locked and cut by the limit, or in
  // another workspace). The person's time is one calendar across their
  // workspaces, so this reads every workspace.
  // //todo: an in-progress task whose timer outlasts its slot
  // (`scheduledEnd` < now) holds no time here; the stored slot is all we know.
  const horizon = addDays(now, DEFAULT_HORIZON_DAYS);
  // idea-exempt: heldTasksWhere() spreads openTaskWhere(), which drops ideas.
  const heldRows = await prisma.task.findMany({
    where: heldTasksWhere(userId, now, horizon),
    select: heldTasksSelect,
  });
  // A task the limit cuts holds nothing: the run takes its time away. (A
  // plan that only looks still sees that time on the row.)
  const cut = new Set(cutIds);
  // Rows an assumed run rewrote still carry their old time in the database.
  const rewritten = new Set([
    ...(options.assume?.movableIds ?? []),
    ...(options.assume?.cutIds ?? []),
  ]);
  const heldBusy = heldBusyBlocks(
    heldRows.filter((row) => !cut.has(row.id) && !rewritten.has(row.id)),
    selectedIds,
    now,
    horizon
  );

  // Energy hours set by hand win over the chronotype curve.
  const chronotype =
    legacySettings.highEnergyStart != null &&
    legacySettings.highEnergyEnd != null
      ? null
      : await loadSchedulingChronotype(userId);

  const circle = tasksInCycles(
    await prisma.task.findMany({
      where: {
        ...openTaskWhere(),
        assigneeId: userId,
        dependsOnId: { not: null },
        status: { not: TaskStatus.COMPLETED },
        isArchived: false,
        trashedAt: null,
      },
      select: { id: true, dependsOnId: true },
    })
  );

  const wholeDayOf = wholeDayOfHints(workSchedules);
  const prefs: SchedulingPreferences = {
    ...buildPreferences(smartPrefs, legacySettings),
    timeZone,
    calibrationFactors: calibration.factors,
    ...(chronotype ? { chronotype } : {}),
    learnedDurationRatio: learnedRatio ?? undefined,
    dayFocus: await loadPlannedFocusHorizon(
      userId,
      timeZone,
      now,
      DEFAULT_HORIZON_DAYS
    ),
    defaultScheduleId:
      workSchedules.find((schedule) => schedule.isDefault)?.id ??
      workSchedules[0]?.id ??
      null,
    workHoursBySchedule: Object.fromEntries(
      workSchedules.map((schedule) => [
        schedule.id,
        schedule.windows.reduce<
          Record<string, Array<{ start: string; end: string }>>
        >((days, window) => {
          const day = String(window.dayOfWeek);
          (days[day] ??= []).push({
            start: window.startTime,
            end: window.endTime,
          });
          return days;
        }, {}),
      ])
    ),
    flexibleHoursOverrides: flexibleHoursOverrides.map((override) => ({
      date: override.date.toISOString().slice(0, 10),
      kind: override.kind,
      startTime: override.startTime,
      endTime: override.endTime,
    })),
  };
  const engineResult = scheduleTasks({
    // A circle of waiting tasks would leave all of it unplaced: the links of
    // the circle are not followed.
    tasks: dbTasks.map((task) => ({
      ...toSchedulableTask(
        circle.has(task.id) ? { ...task, dependsOnId: null } : task,
        timeZone
      ),
      wholeDayScheduleId: wholeDayOf(task),
      ...(options.keepPlaced
        ? {
            placed: placedSpans(task),
            placedEstimate: task.placedEstimate,
          }
        : {}),
    })),
    keepPlaced: options.keepPlaced,
    busyBlocks: [
      ...busyEvents.map(
        (event): CalendarBusyBlock => ({
          id: event.id,
          title: "Busy",
          start: event.start,
          end: event.end,
          source: "calendar",
        })
      ),
      // Personal time (Lunch, Walk, Gym...) is protected: no task is placed
      // in it, repeats and blocks linked to an event included.
      ...personalBusy,
      ...heldBusy,
    ],
    // Energy windows no longer constrain placement. They narrowed the day to
    // a few hours, so tasks either piled into those hours or found no slot at
    // all, and anything with a hard deadline then fell through to the
    // overflow path — which ignores work hours entirely and could land a task
    // at three in the morning. Owner decision 2026-08-31: schedule against
    // work hours only. `EnergyProfileWindow` rows are left untouched in the
    // database, so an assistant can still read them as a stated preference;
    // they simply no longer decide where a block goes.
    energyProfile: { windows: [] },
    prefs,
    now,
  });
  // Reschedule-on-miss never carries a task of an open day plan to a later
  // day (openspec finish-today-daily-planner, D4).
  const guarded = await guardActiveDayPlans(
    userId,
    timeZone,
    engineResult,
    now
  );
  // A habit with no room on its day is a day without it, not work that did not
  // fit: nobody is told.
  const habitDays = new Set(
    dbTasks.filter((t) => t.source === HABIT_TASK_SOURCE).map((t) => t.id)
  );
  const result = habitDays.size
    ? {
        ...guarded,
        unscheduled: guarded.unscheduled.filter(
          (t) => !habitDays.has(t.taskId)
        ),
      }
    : guarded;

  // A task left where it is is not the run's to write.
  const kept = new Set(engineResult.keptIds);
  const movableIds = dbTasks
    .filter(
      (task) => !task.scheduleLocked && !task.isFrozen && !kept.has(task.id)
    )
    .map((task) => task.id);
  return {
    now,
    timeZone,
    dbTasks,
    movableIds,
    cutIds,
    keptIds: engineResult.keptIds,
    result,
    windowsOn: (date: Date) => getWorkWindows(date, prefs),
  };
}

/** The run `scheduleAllTasksForUser` would make now, returned not written. */
export async function planScheduleForUser(
  userId: string,
  options: PlanOptions = {}
): Promise<SchedulePlan> {
  const { now, timeZone, movableIds, cutIds, keptIds, result, windowsOn } =
    await computePlan(userId, options);
  return { now, timeZone, movableIds, cutIds, keptIds, result, windowsOn };
}

async function scheduleAllTasksForUserLocked(
  userId: string,
  options: { workspaceId?: string; keepPlaced?: boolean }
): Promise<{ tasks: TaskWithRelations[]; scheduleResult: ScheduleResult }> {
  try {
    logger.info("Starting task scheduling for user", { userId }, LOG_SOURCE);

    const { now, timeZone, dbTasks, movableIds, cutIds, keptIds, result } =
      await computePlan(userId, options);
    const kept = new Set(keptIds);
    // Read again, right before the writes: a time given since the plan was
    // made is not this run's.
    const trail = options.keepPlaced
      ? await startTrail([...movableIds, ...cutIds])
      : null;

    if (cutIds.length > 0) {
      await prisma.task.updateMany({
        where: { id: { in: cutIds }, assigneeId: userId },
        data: {
          scheduledStart: null,
          scheduledEnd: null,
          scheduleScore: null,
          scheduleAtRisk: false,
        },
      });
      await prisma.scheduledBlock.deleteMany({
        where: { userId, taskId: { in: cutIds } },
      });
    }

    // What the person did while this run was thinking wins: a task they gave a
    // time to, took out of planning, closed or threw away since it was read is
    // not the run's to write any more.
    const stillOurs = {
      assigneeId: userId,
      scheduleLocked: false,
      isFrozen: false,
      OR: [{ isAutoScheduled: true }, { autoScheduled: true }],
      ...NOT_IN_SOMEDAY,
      status: { notIn: [TaskStatus.COMPLETED, TaskStatus.IN_PROGRESS] },
      isArchived: false,
      trashedAt: null,
    };
    await prisma.task.updateMany({
      where: { id: { in: movableIds }, ...stillOurs },
      data: {
        scheduledStart: null,
        scheduledEnd: null,
        scheduleScore: null,
        scheduleAtRisk: false,
      },
    });
    await prisma.scheduledBlock.deleteMany({
      where: { userId, taskId: { in: movableIds }, task: stillOurs },
    });

    const firstBlockByTask = new Map<string, (typeof result.blocks)[number]>();
    for (const block of result.blocks) {
      const existing = firstBlockByTask.get(block.taskId);
      if (!existing || block.start < existing.start) {
        firstBlockByTask.set(block.taskId, block);
      }
    }

    // A habit's day is in the lists while it has an hour, and only then.
    for (const noSlot of [true, false]) {
      const ids = dbTasks
        .filter(
          (task) =>
            task.source === HABIT_TASK_SOURCE &&
            !task.scheduleLocked &&
            !task.isFrozen &&
            // Left where it is (`keepPlaced`): it has its hour, and no block here.
            !kept.has(task.id) &&
            task.noSlot !== noSlot &&
            firstBlockByTask.has(task.id) !== noSlot
        )
        .map((task) => task.id);
      if (ids.length > 0)
        await prisma.task.updateMany({
          where: { id: { in: ids }, ...stillOurs },
          data: { noSlot },
        });
    }

    const atRiskIds = new Set((result.atRisk ?? []).map((t) => t.taskId));
    // Always easy start counts a task given a LATER calendar day; a new time
    // on the same day, or an earlier day, is not a reschedule.
    const previousStart = new Map(
      dbTasks
        .filter(
          (task) =>
            task.scheduledStart && !task.scheduleLocked && !task.isFrozen
        )
        .map((task) => [task.id, task.scheduledStart as Date])
    );
    const estimates = new Map(
      dbTasks.map((task) => [task.id, estimateOf(task)])
    );
    const written = await Promise.all(
      [...firstBlockByTask.values()].map(async (block) => {
        const before = previousStart.get(block.taskId);
        const movedDay =
          before !== undefined && placedLater(before, block.start, timeZone);
        const write = prisma.task.update({
          where: { id: block.taskId, ...stillOurs },
          data: {
            scheduledStart: block.start,
            scheduledEnd: block.end,
            isAutoScheduled: true,
            autoScheduled: true,
            scheduleScore: 1,
            placedEstimate: estimates.get(block.taskId),
            scheduleAtRisk: atRiskIds.has(block.taskId),
            lastScheduled: now,
            replanTrail: trail?.to(block.taskId, {
              scheduledStart: block.start,
              scheduledEnd: block.end,
              lastScheduled: now,
              scheduledBlocks: result.blocks.filter(
                ({ taskId }) => taskId === block.taskId
              ),
            }),
            ...(movedDay ? { rescheduleCount: { increment: 1 } } : {}),
          },
        });
        try {
          await write;
          return block.taskId;
        } catch (error) {
          // Not found under `stillOurs`: the person has it now.
          if ((error as { code?: string } | null)?.code === "P2025")
            return null;
          throw error;
        }
      })
    );
    const writtenIds = new Set(written);
    const keptBlocks = result.blocks.filter((block) =>
      writtenIds.has(block.taskId)
    );
    if (keptBlocks.length > 0) {
      await prisma.scheduledBlock.createMany({
        data: keptBlocks.map((block) => ({
          taskId: block.taskId,
          userId,
          start: block.start,
          end: block.end,
          chunkIndex: block.chunkIndex,
          chunkCount: block.chunkCount,
          isFrozen: block.isFrozen,
        })),
        skipDuplicates: true,
      });
    }

    if (trail) await trail.leftWithoutPlace([...firstBlockByTask.keys()]);

    // A task with an event in the person's own calendar that now stands
    // somewhere else: the event has to follow (`repushDirtyBlocks`).
    const movedEventIds = dbTasks
      .filter((task) => {
        if (!task.blockEventId || !movableIds.includes(task.id)) return false;
        const block = firstBlockByTask.get(task.id);
        return (
          block?.start.getTime() !== task.scheduledStart?.getTime() ||
          block?.end.getTime() !== task.scheduledEnd?.getTime()
        );
      })
      .map((task) => task.id);
    if (movedEventIds.length > 0) {
      await prisma.task.updateMany({
        where: { id: { in: movedEventIds }, ...stillOurs },
        data: { blockDirty: true },
      });
    }

    const updatedDbTasks = (await prisma.task.findMany({
      where: {
        ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
        ...openTaskWhere(),
        assigneeId: userId,
        isArchived: false,
        AND: [activeProjectTaskWhere],
      },
      include: {
        tags: true,
        project: true,
        scheduledBlocks: { orderBy: { chunkIndex: "asc" } },
      },
      orderBy: {
        createdAt: "desc",
      },
    })) as DbTaskWithRelations[];

    const tasksWithRelations = updatedDbTasks.map(
      convertDbTaskToTaskWithRelations
    );

    if (result.atRisk?.length) {
      logger.warn(
        "Tasks placed after their due date: no free time before it",
        { userId, taskIds: result.atRisk.map((task) => task.taskId) },
        LOG_SOURCE
      );
    }

    logger.info(
      "Task scheduling completed successfully",
      { userId, summary: JSON.stringify(summarizeSchedule(result)) },
      LOG_SOURCE
    );

    return { tasks: tasksWithRelations, scheduleResult: result };
  } catch (error) {
    logger.error(
      "Error scheduling tasks",
      {
        error: error instanceof Error ? error.message : String(error),
        userId,
      },
      LOG_SOURCE
    );
    throw error;
  }
}

export async function scheduleAllTasksForUser(
  userId: string,
  options: { workspaceId?: string; keepPlaced?: boolean } = {}
): Promise<TaskWithRelations[]> {
  const { tasks } = await scheduleAllTasksForUserDetailed(userId, options);
  return tasks;
}
