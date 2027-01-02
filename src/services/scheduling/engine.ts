import {
  addCalendarDays,
  formatInTimeZone,
  fromZonedTime,
  startOfDayInTimeZone,
} from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import type { Chronotype } from "@/lib/needt3/chronotype";
import type { UnscheduledReason } from "@/lib/scheduling-reasons";

import { type DayFocusMap, focusLeanDay } from "./day-focus-lean";
import { leanTowardEnergy } from "./energy-lean";

const LOG_SOURCE = "SchedulingEngine";

export type SchedulingEnergyLevel = "LOW" | "MEDIUM" | "HIGH";
export type SchedulingTaskPriority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

export interface SchedulableTask {
  id: string;
  title: string;
  assigneeId: string | null;
  status?: string;
  createdAt?: Date;
  estimatedMinutes?: number | null;
  durationMinutes?: number | null;
  minChunkMinutes?: number | null;
  maxChunkMinutes?: number | null;
  deadline?: Date | null;
  /** Earliest instant this task may be placed. */
  availableFrom?: Date | null;
  /**
   * "YYYY-MM-DD" in the person's zone: the day they typed or picked in the app
   * to do the task on. Never before it, and with no room left that day the next
   * working hour, which is no missed deadline. Only these tasks read a date
   * this way; every other row keeps the rules below.
   */
  chosenDay?: string | null;
  /** May use free time outside Work Schedule, but never end after deadline. */
  hardDeadline?: boolean;
  priority: SchedulingTaskPriority;
  energyRequired: SchedulingEnergyLevel;
  contextTag?: string | null;
  /** The task's project, for the soft day focus preference. */
  projectId?: string | null;
  isFrozen?: boolean;
  dependsOnId?: string | null;
  dependencyIds?: string[];
  completedDependencyIds?: string[];
  autoScheduled?: boolean;
  scheduledStart?: Date | null;
  scheduledEnd?: Date | null;
  scheduleId?: string | null;
  /**
   * The whole day `scheduleId` is a part of, when that part is a hint and not
   * hours the person chose. With no room left in the part, the task takes
   * another hour of the same day before it takes another day.
   */
  wholeDayScheduleId?: string | null;
  isRecurring?: boolean;
  recurrenceRule?: string | null;
  /** The blocks the task has now. Read only with `keepPlaced`. */
  placed?: PlacedSpan[];
  /** The estimate `placed` was given for; null on a place nobody recorded. */
  placedEstimate?: number | null;
}

export interface PlacedSpan {
  start: Date;
  end: Date;
  chunkIndex: number;
  chunkCount: number;
}

export interface CalendarBusyBlock {
  id: string;
  title: string;
  start: Date;
  end: Date;
  source: "calendar" | "task" | "frozen";
}

export interface EnergyProfileWindow {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  energyLevel: SchedulingEnergyLevel;
}

export interface EnergyProfile {
  windows: EnergyProfileWindow[];
}

export interface WorkHoursWindow {
  start: string;
  end: string;
}

export interface FlexibleHoursOverride {
  date: string;
  kind: "START_LATER" | "STOP_EARLY" | "BLOCK_HOURS" | "BLOCK_WHOLE_DAY";
  startTime?: string | null;
  endTime?: string | null;
}

export type WorkHoursMap = Record<string, WorkHoursWindow | WorkHoursWindow[]>;

export interface SchedulingPreferences {
  workHours: WorkHoursMap;
  defaultScheduleId?: string | null;
  workHoursBySchedule?: Record<string, WorkHoursMap>;
  flexibleHoursOverrides?: FlexibleHoursOverride[];
  bufferMinutes: number;
  maxDeepWorkPerDay: number;
  minBreakMinutes: number;
  autoRescheduleOnMiss: boolean;
  enableBodyDoubling: boolean;
  enableTaskBatching: boolean;
  hardStopTime: string;
  bufferMultiplier: number;
  /** How many days ahead of now to look for a slot; left out, the usual 21.
      A preview that shows one week passes less. */
  searchDays?: number;
  /**
   * IANA zone of the person (UserSettings.timeZone). Work hours, days, energy
   * windows and overrides are wall-clock in this zone. The process clock is
   * UTC in production, so without it hours would be read as UTC. Left out, the
   * engine falls back to the process's local zone.
   */
  timeZone?: string;
  calibrationFactors?: Record<string, number>;
  /**
   * Planned focus projects per local date (day focus). A task with a project
   * leans, at most a week, toward a day that plans its project; deadlines win.
   * Empty or left out: placement is exactly as before.
   */
  dayFocus?: DayFocusMap;
  /**
   * The person's chronotype (`energy_curve`). Heavy and light tasks lean, on
   * the day they already have, toward the hours that suit them. Left out:
   * placement is exactly as before.
   */
  chronotype?: Chronotype;
  /**
   * Real time over estimate, learned from the person's finished tasks (only
   * with "Let Needt learn about me" on). Scales a task's length unless its
   * context already has a calibration factor, so the two never stack.
   */
  learnedDurationRatio?: number;
}

export interface ScheduledBlock {
  taskId: string;
  title: string;
  start: Date;
  end: Date;
  chunkIndex: number;
  chunkCount: number;
  energyRequired: SchedulingEnergyLevel;
  contextTag?: string | null;
  isFrozen: boolean;
}

export interface UnscheduledTask {
  taskId: string;
  title: string;
  reason: UnscheduledReason;
}

export interface ScheduleResult {
  blocks: ScheduledBlock[];
  unscheduled: UnscheduledTask[];
  frozenBlocks: ScheduledBlock[];
  /**
   * Placed, but after the due date: nothing fit inside work hours before it, so
   * the task took the earliest slot there was. Not part of `unscheduled`
   * because the task does have a time.
   */
  atRisk?: AtRiskTask[];
  /** With `keepPlaced`: tasks left where they are. Not in `blocks`. */
  keptIds?: string[];
  /** With `keepPlaced`: why each other task that had a place lost it. */
  rejected?: Record<string, PlaceRefusal>;
}

/** Why a place a task had is not kept. */
export type PlaceRefusal =
  /** Every block is over: the task was missed. */
  | "passed"
  /** Moved aside for a task that would miss its Deadline. */
  | "released"
  | "estimate"
  | "length"
  | "dependency"
  | "before_start"
  | "overlap"
  | "outside_hours"
  /** Ends after the Deadline, and laying out again ends in time. */
  | "deadline"
  /** Not on the chosen day, and laying out again gets that day. */
  | "other_day";

export interface AtRiskTask {
  taskId: string;
  title: string;
  reason: "DEADLINE_AT_RISK";
  /** The instant the task had to finish by. */
  deadline: Date;
}

interface OccupiedBlock {
  id: string;
  title: string;
  start: Date;
  end: Date;
}

interface TaskChunk {
  task: SchedulableTask;
  minutes: number;
  bufferAfterMinutes: number;
  chunkIndex: number;
  chunkCount: number;
}

const DEFAULT_ESTIMATE_MINUTES = 30;
const DEFAULT_MIN_CHUNK_MINUTES = 25;
const DEFAULT_SEARCH_DAYS = 21;
const SLOT_STEP_MINUTES = 15;
/**
 * Hard stop for every loop that walks day by day. The planning horizon is 21
 * days, so this is never reached on purpose; it exists so a stepping bug can
 * cost one logged line instead of hanging the scheduler and the worker.
 */
const MAX_DAY_STEPS = 400;

const PRIORITY_WEIGHT: Record<SchedulingTaskPriority, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  URGENT: 4,
};

function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

function startOfDay(date: Date, timeZone?: string): Date {
  if (timeZone) return startOfDayInTimeZone(date, timeZone);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * Midnight of the next calendar day. Adding 24 hours is wrong on a 23- or
 * 25-hour clock-change day: from 00:00 on a 25-hour day it lands on 23:00 the
 * same day, so the day never advances.
 */
function nextDayStart(date: Date, timeZone?: string): Date {
  return startOfDay(
    addCalendarDays(startOfDay(date, timeZone), 1, timeZone),
    timeZone
  );
}

/**
 * The instant a task must finish by. A date-only due date is stored as UTC
 * midnight and means the whole day in the person's zone, so it ends when that
 * day does; reading it as the instant would cut the due day itself off in any
 * zone ahead of UTC. A date with a time of day is used as it is.
 */
export function effectiveDeadline(deadline: Date, timeZone?: string): Date {
  const iso = deadline.toISOString();
  if (!iso.endsWith("T00:00:00.000Z")) return deadline;
  const day = iso.slice(0, 10);
  if (!timeZone) return new Date(deadline.getTime() + 24 * 60 * 60_000);
  return nextDayStart(fromZonedTime(`${day}T00:00:00`, timeZone), timeZone);
}

/**
 * A recurring series row carries its current occurrence in its date-only
 * deadline (the due date). It may not be placed before that day starts, so a
 * weekly task completed early comes back on its day and not again today.
 * Everything else keeps its own earliest start.
 */
function recurringOccurrenceStart(
  task: SchedulableTask,
  timeZone?: string
): Date | null | undefined {
  if (!task.isRecurring || !task.deadline) return task.availableFrom;
  const iso = task.deadline.toISOString();
  if (!iso.endsWith("T00:00:00.000Z")) return task.availableFrom;
  const dayStart = timeZone
    ? fromZonedTime(`${iso.slice(0, 10)}T00:00:00`, timeZone)
    : task.deadline;
  return task.availableFrom && task.availableFrom > dayStart
    ? task.availableFrom
    : dayStart;
}

/** A task on its chosen day: that day's start, and its end unless it has a limit. */
function onChosenDay(
  task: SchedulableTask & { chosenDay: string },
  timeZone?: string
): SchedulableTask {
  const startOf = (day: string) => fromZonedTime(`${day}T00:00:00`, timeZone!);
  const start = startOf(task.chosenDay);
  const limit = task.deadline;
  const limitDay = limit && formatInTimeZone(limit, timeZone!, "yyyy-MM-dd");
  return {
    ...task,
    availableFrom:
      task.availableFrom && task.availableFrom > start
        ? task.availableFrom
        : start,
    deadline: !limit
      ? nextDayStart(start, timeZone)
      : // A limit named as a day lasts to the end of it.
        limitDay && startOf(limitDay).getTime() === limit.getTime()
        ? nextDayStart(limit, timeZone)
        : effectiveDeadline(limit, timeZone),
  };
}

/** `date`'s calendar day at wall-clock `time` ("HH:mm") in the zone. */
function setTime(date: Date, time: string, timeZone?: string): Date {
  const [hours, minutes] = time.split(":").map(Number);
  if (timeZone) {
    const day = formatInTimeZone(date, timeZone, "yyyy-MM-dd");
    return fromZonedTime(
      `${day}T${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00`,
      timeZone
    );
  }
  const next = new Date(date);
  next.setHours(hours, minutes, 0, 0);
  return next;
}

function minutesBetween(start: Date, end: Date): number {
  return Math.max(0, Math.round((end.getTime() - start.getTime()) / 60_000));
}

function roundUpToStep(date: Date, stepMinutes = SLOT_STEP_MINUTES): Date {
  const stepMs = stepMinutes * 60_000;
  return new Date(Math.ceil(date.getTime() / stepMs) * stepMs);
}

function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && aEnd > bStart;
}

function isDone(task: SchedulableTask): boolean {
  return task.status === "completed";
}

/** Weekday 0 (Sunday) to 6 in the zone. */
function dayKey(date: Date, timeZone?: string): string {
  if (timeZone) {
    return String(Number(formatInTimeZone(date, timeZone, "i")) % 7);
  }
  return String(date.getDay());
}

function localDateKey(date: Date, timeZone?: string): string {
  if (timeZone) return formatInTimeZone(date, timeZone, "yyyy-MM-dd");
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function normalizeWindows(
  value: WorkHoursWindow | WorkHoursWindow[] | undefined
): WorkHoursWindow[] {
  if (!value) return [];
  return (Array.isArray(value) ? value : [value])
    .filter((window) => window.start < window.end)
    .sort((a, b) => a.start.localeCompare(b.start));
}

export function applyFlexibleHoursOverrides(
  windows: WorkHoursWindow[],
  overrides: FlexibleHoursOverride[]
): WorkHoursWindow[] {
  let result = [...windows];

  for (const override of overrides) {
    if (override.kind === "BLOCK_WHOLE_DAY") return [];

    if (override.kind === "START_LATER" && override.startTime) {
      const startTime = override.startTime;
      result = result
        .map((window) => ({
          ...window,
          start: window.start > startTime ? window.start : startTime,
        }))
        .filter((window) => window.start < window.end);
      continue;
    }

    if (override.kind === "STOP_EARLY" && override.endTime) {
      const endTime = override.endTime;
      result = result
        .map((window) => ({
          ...window,
          end: window.end < endTime ? window.end : endTime,
        }))
        .filter((window) => window.start < window.end);
      continue;
    }

    if (
      override.kind === "BLOCK_HOURS" &&
      override.startTime &&
      override.endTime
    ) {
      result = result.flatMap((window) => {
        if (
          override.endTime! <= window.start ||
          override.startTime! >= window.end
        ) {
          return [window];
        }

        const pieces: WorkHoursWindow[] = [];
        if (window.start < override.startTime!) {
          pieces.push({ start: window.start, end: override.startTime! });
        }
        if (window.end > override.endTime!) {
          pieces.push({ start: override.endTime!, end: window.end });
        }
        return pieces;
      });
    }
  }

  return result;
}

export function getWorkWindows(
  date: Date,
  prefs: SchedulingPreferences,
  scheduleId?: string | null
): Array<{ start: Date; end: Date }> {
  const resolvedScheduleId = scheduleId ?? prefs.defaultScheduleId ?? null;
  const scheduleHours =
    (resolvedScheduleId
      ? prefs.workHoursBySchedule?.[resolvedScheduleId]
      : undefined) ?? prefs.workHours;
  const overrides = (prefs.flexibleHoursOverrides ?? []).filter(
    (override) => override.date === localDateKey(date, prefs.timeZone)
  );
  const windows = applyFlexibleHoursOverrides(
    normalizeWindows(scheduleHours[dayKey(date, prefs.timeZone)]),
    overrides
  );
  // The end of the working day caps the working hours, not hours a task was
  // given on purpose: an "Evenings" schedule starts where the day ends.
  const ownHours =
    resolvedScheduleId !== (prefs.defaultScheduleId ?? null) &&
    scheduleHours !== prefs.workHours;
  const hardStop = setTime(date, prefs.hardStopTime, prefs.timeZone);

  return windows
    .map((window) => {
      const start = setTime(date, window.start, prefs.timeZone);
      const windowEnd = setTime(date, window.end, prefs.timeZone);
      return {
        start,
        end: ownHours || windowEnd < hardStop ? windowEnd : hardStop,
      };
    })
    .filter((window) => window.start < window.end);
}

function getEnergyWindowsForDay(
  date: Date,
  profile: EnergyProfile,
  timeZone?: string
): Array<{ start: Date; end: Date; energyLevel: SchedulingEnergyLevel }> {
  return profile.windows
    .filter((window) => String(window.dayOfWeek) === dayKey(date, timeZone))
    .map((window) => ({
      start: setTime(date, window.startTime, timeZone),
      end: setTime(date, window.endTime, timeZone),
      energyLevel: window.energyLevel,
    }))
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

function energyMatches(
  required: SchedulingEnergyLevel,
  candidate: SchedulingEnergyLevel,
  strict: boolean
): boolean {
  if (!strict) {
    return true;
  }

  if (required === "HIGH") {
    return candidate === "HIGH";
  }

  if (required === "MEDIUM") {
    return candidate === "MEDIUM" || candidate === "HIGH";
  }

  return true;
}

function hasEnergyMatch(
  start: Date,
  end: Date,
  task: SchedulableTask,
  profile: EnergyProfile,
  strict: boolean,
  timeZone?: string
): boolean {
  if (!strict) {
    return true;
  }

  const windows = getEnergyWindowsForDay(start, profile, timeZone);
  if (windows.length === 0) {
    return task.energyRequired !== "HIGH";
  }

  return windows.some(
    (window) =>
      start >= window.start &&
      end <= window.end &&
      energyMatches(task.energyRequired, window.energyLevel, strict)
  );
}

function hasConflict(
  start: Date,
  end: Date,
  occupied: OccupiedBlock[],
  spacingMinutes: number
): boolean {
  const spacedStart = addMinutes(start, -spacingMinutes);
  const spacedEnd = addMinutes(end, spacingMinutes);
  return occupied.some((block) =>
    overlaps(spacedStart, spacedEnd, block.start, block.end)
  );
}

function sortTasks(tasks: SchedulableTask[], now: Date): SchedulableTask[] {
  const sortedByPriority = [...tasks].sort((a, b) => {
    const asapDelta =
      Number(b.priority === "URGENT") - Number(a.priority === "URGENT");
    if (asapDelta !== 0) return asapDelta;

    const hardDeadlineDelta =
      Number(Boolean(b.hardDeadline && b.deadline)) -
      Number(Boolean(a.hardDeadline && a.deadline));
    if (hardDeadlineDelta !== 0) return hardDeadlineDelta;

    const deadlinePresenceDelta =
      Number(Boolean(b.deadline)) - Number(Boolean(a.deadline));
    if (deadlinePresenceDelta !== 0) return deadlinePresenceDelta;

    if (a.deadline && b.deadline) {
      const deadlineDelta = a.deadline.getTime() - b.deadline.getTime();
      if (deadlineDelta !== 0) return deadlineDelta;
    }

    const priorityDelta =
      PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
    if (priorityDelta !== 0) return priorityDelta;

    const durationDelta =
      (a.estimatedMinutes ?? a.durationMinutes ?? DEFAULT_ESTIMATE_MINUTES) -
      (b.estimatedMinutes ?? b.durationMinutes ?? DEFAULT_ESTIMATE_MINUTES);
    if (durationDelta !== 0) return durationDelta;

    const availableFromDelta =
      (a.availableFrom?.getTime() ?? now.getTime()) -
      (b.availableFrom?.getTime() ?? now.getTime());
    if (availableFromDelta !== 0) return availableFromDelta;

    const recurrenceDelta =
      Number(Boolean(b.isRecurring)) - Number(Boolean(a.isRecurring));
    if (recurrenceDelta !== 0) return recurrenceDelta;

    const createdAtDelta =
      (a.createdAt?.getTime() ?? now.getTime()) -
      (b.createdAt?.getTime() ?? now.getTime());
    if (createdAtDelta !== 0) return createdAtDelta;

    const contextDelta = (a.contextTag ?? "").localeCompare(b.contextTag ?? "");
    if (contextDelta !== 0) return contextDelta;

    const titleDelta = a.title.localeCompare(b.title);
    if (titleDelta !== 0) return titleDelta;

    return a.id.localeCompare(b.id);
  });
  const taskById = new Map(sortedByPriority.map((task) => [task.id, task]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const result: SchedulableTask[] = [];

  const visit = (task: SchedulableTask) => {
    if (visited.has(task.id)) return;
    // Cycles are rejected when dependencies are written. This guard keeps the
    // pure engine deterministic if corrupt legacy data is encountered.
    if (visiting.has(task.id)) return;
    visiting.add(task.id);
    const dependencyIds = [
      ...(task.dependsOnId ? [task.dependsOnId] : []),
      ...(task.dependencyIds ?? []),
    ];
    for (const dependencyId of new Set(dependencyIds)) {
      const dependency = taskById.get(dependencyId);
      if (dependency) visit(dependency);
    }
    visiting.delete(task.id);
    visited.add(task.id);
    result.push(task);
  };

  for (const task of sortedByPriority) visit(task);
  return result;
}

function splitTaskIntoChunks(
  task: SchedulableTask,
  prefs: SchedulingPreferences
): TaskChunk[] {
  const contextFactor = task.contextTag
    ? prefs.calibrationFactors?.[task.contextTag.toLowerCase()]
    : undefined;
  const baseEstimate =
    task.estimatedMinutes ?? task.durationMinutes ?? DEFAULT_ESTIMATE_MINUTES;
  const rawEstimate =
    prefs.learnedDurationRatio && contextFactor === undefined
      ? Math.max(
          5,
          Math.round((baseEstimate * prefs.learnedDurationRatio) / 5) * 5
        )
      : baseEstimate;
  const estimateFactor = Math.max(1, contextFactor ?? prefs.bufferMultiplier);
  const minChunk = Math.max(
    1,
    task.minChunkMinutes ?? DEFAULT_MIN_CHUNK_MINUTES
  );
  const maxChunk = Math.max(minChunk, task.maxChunkMinutes ?? rawEstimate);
  const chunks: number[] = [];
  let remaining = Math.max(1, rawEstimate);

  while (remaining > 0) {
    let chunk = Math.min(maxChunk, remaining);
    const leftover = remaining - chunk;

    if (leftover > 0 && leftover < minChunk) {
      chunk = Math.max(minChunk, remaining - minChunk);
    }

    chunks.push(chunk);
    remaining -= chunk;
  }

  return chunks.map((minutes, index) => ({
    task,
    minutes,
    bufferAfterMinutes: Math.max(0, Math.ceil(minutes * (estimateFactor - 1))),
    chunkIndex: index,
    chunkCount: chunks.length,
  }));
}

function findDependencyReadyAt(
  task: SchedulableTask,
  placedTaskEnds: Map<string, Date>,
  unscheduledTaskIds: Set<string>,
  now: Date
): Date | null {
  const dependencies = new Set([
    ...(task.dependsOnId ? [task.dependsOnId] : []),
    ...(task.dependencyIds ?? []),
  ]);
  if (dependencies.size === 0) {
    return now;
  }

  const completed = new Set(task.completedDependencyIds ?? []);
  let readyAt = now;
  for (const dependencyId of dependencies) {
    if (completed.has(dependencyId)) continue;
    if (unscheduledTaskIds.has(dependencyId)) return null;
    const end = placedTaskEnds.get(dependencyId);
    if (!end) return null;
    if (end > readyAt) readyAt = end;
  }

  return readyAt;
}

function findSlot(
  chunk: TaskChunk,
  occupied: OccupiedBlock[],
  profile: EnergyProfile,
  prefs: SchedulingPreferences,
  earliestStart: Date,
  planningHorizonEnd: Date,
  deepWorkByDay: Map<string, number>,
  strictEnergy: boolean,
  ignoreEnergyLimits = false,
  beforeDeadline = true
): { start: Date; end: Date } | null {
  const spacingMinutes = Math.max(prefs.bufferMinutes, prefs.minBreakMinutes);
  const searchEnd =
    beforeDeadline && chunk.task.deadline
      ? chunk.task.deadline < planningHorizonEnd
        ? chunk.task.deadline
        : planningHorizonEnd
      : planningHorizonEnd;
  let day = startOfDay(earliestStart, prefs.timeZone);

  for (let steps = 0; day <= searchEnd; steps += 1) {
    if (steps >= MAX_DAY_STEPS) {
      logger.error(
        "Slot search hit the day cap and stopped",
        { taskId: chunk.task.id, day: day.toISOString(), cap: MAX_DAY_STEPS },
        LOG_SOURCE
      );
      return null;
    }
    const workWindows = getWorkWindows(day, prefs, chunk.task.scheduleId);
    for (const work of workWindows) {
      let cursor = roundUpToStep(
        earliestStart > work.start ? earliestStart : work.start
      );

      while (cursor < work.end) {
        const end = addMinutes(cursor, chunk.minutes);

        if (end <= work.end && end <= searchEnd) {
          const deepWorkKey = localDateKey(cursor, prefs.timeZone);
          const currentDeepWork = deepWorkByDay.get(deepWorkKey) ?? 0;
          const fitsDeepWork =
            ignoreEnergyLimits ||
            chunk.task.energyRequired !== "HIGH" ||
            currentDeepWork + chunk.minutes <= prefs.maxDeepWorkPerDay;

          if (
            fitsDeepWork &&
            !hasConflict(cursor, end, occupied, spacingMinutes) &&
            (ignoreEnergyLimits ||
              hasEnergyMatch(
                cursor,
                end,
                chunk.task,
                profile,
                strictEnergy,
                prefs.timeZone
              ))
          ) {
            return { start: cursor, end };
          }
        }

        cursor = addMinutes(cursor, SLOT_STEP_MINUTES);
      }
    }

    const following = nextDayStart(day, prefs.timeZone);
    if (following <= day) {
      logger.error(
        "Slot search could not advance to the next day",
        { taskId: chunk.task.id, day: day.toISOString() },
        LOG_SOURCE
      );
      return null;
    }
    day = following;
  }

  return null;
}

/**
 * Day focus is a soft preference: when the first-fit day plans other projects
 * and a day within a week plans this task's project, the task takes a slot on
 * that day if one exists. A deadline close by, a hard deadline, or no such slot
 * leaves the first fit alone, so focus never blocks or delays past a due date.
 */
function leanTowardFocus(
  firstFit: { start: Date; end: Date } | null,
  task: SchedulableTask,
  prefs: SchedulingPreferences,
  search: (earliest: Date) => { start: Date; end: Date } | null,
  cursor: Date
): { start: Date; end: Date } | null {
  const map = prefs.dayFocus;
  if (!firstFit || !map || map.size === 0 || !task.projectId) return firstFit;
  const timeZone = prefs.timeZone;
  const guardTask = {
    deadlineKey: task.deadline
      ? localDateKey(effectiveDeadline(task.deadline, timeZone), timeZone)
      : null,
    hardDeadline: task.hardDeadline,
  };
  let found: { start: Date; end: Date } | null = null;
  const day = focusLeanDay({
    map,
    firstFitDayKey: localDateKey(firstFit.start, timeZone),
    projectId: task.projectId,
    task: guardTask,
    fits: (key) => {
      const open = fromZonedTime(`${key}T00:00:00`, timeZone ?? "UTC");
      const slot = search(open > cursor ? open : cursor);
      if (!slot || localDateKey(slot.start, timeZone) !== key) return false;
      found = slot;
      return true;
    },
  });
  return day && found ? found : firstFit;
}

/**
 * Last resort before a deadline: relax the energy and deep-work limits, but
 * never the work schedule. A deadline does not move a task outside the
 * person's work hours. For a hard deadline, when nothing fits inside them
 * before it the task stays unplaced and is reported as HARD_DEADLINE_MISSED;
 * for a due date it is placed after it and reported as at risk.
 */
function findHardDeadlineOverflowSlot(
  chunk: TaskChunk,
  occupied: OccupiedBlock[],
  profile: EnergyProfile,
  prefs: SchedulingPreferences,
  earliestStart: Date,
  planningHorizonEnd: Date,
  deepWorkByDay: Map<string, number>
): { start: Date; end: Date } | null {
  if (!chunk.task.deadline) return null;
  return findSlot(
    chunk,
    occupied,
    profile,
    prefs,
    earliestStart,
    planningHorizonEnd,
    deepWorkByDay,
    false,
    true
  );
}

/** The Deadline, or the chosen day, is behind: no place can meet it. */
function isOver(task: SchedulableTask, input: ScheduleInput): boolean {
  if (task.deadline && task.deadline <= input.now) return true;
  return Boolean(
    task.chosenDay &&
      task.chosenDay < localDateKey(input.now, input.prefs.timeZone)
  );
}

/**
 * What keeps the blocks a task still has ahead from being a place the
 * scheduler could give it now; null when nothing does. Lateness is named
 * last, so that it is the answer only when it is the one thing wrong.
 */
function misfit(
  task: SchedulableTask,
  ahead: PlacedSpan[],
  input: ScheduleInput,
  taken: ReadonlyArray<{ start: Date; end: Date }>,
  placedTaskEnds: Map<string, Date>
): PlaceRefusal | null {
  const { prefs, now } = input;
  /* Only the person changing the estimate takes the place away. The learned
     ratio moves by itself as tasks are finished, and must move nothing. */
  const estimate =
    task.estimatedMinutes ?? task.durationMinutes ?? DEFAULT_ESTIMATE_MINUTES;
  if (task.placedEstimate != null) {
    if (task.placedEstimate !== estimate) return "estimate";
  } else {
    // A place with no record: as long as the estimate, plain or as scaled now.
    const length = task.placed!.reduce(
      (sum, span) => sum + minutesBetween(span.start, span.end),
      0
    );
    const scaled = splitTaskIntoChunks(task, prefs).reduce(
      (sum, chunk) => sum + chunk.minutes,
      0
    );
    if (length !== estimate && length !== scaled) return "length";
  }

  const readyAt = findDependencyReadyAt(task, placedTaskEnds, new Set(), now);
  if (!readyAt) return "dependency";
  const earliest =
    task.availableFrom && task.availableFrom > readyAt
      ? task.availableFrom
      : readyAt;

  if (ahead.some(({ start }) => start < earliest)) {
    return ahead.some(({ start }) => start < readyAt)
      ? "dependency"
      : "before_start";
  }
  if (
    ahead.some(({ start, end }) =>
      taken.some((b) => overlaps(start, end, b.start, b.end))
    )
  ) {
    return "overlap";
  }
  const inHours = ahead.every(({ start, end }) =>
    [task.scheduleId, task.wholeDayScheduleId ?? task.scheduleId].some(
      (scheduleId) =>
        getWorkWindows(start, prefs, scheduleId).some(
          (window) => window.start <= start && end <= window.end
        )
    )
  );
  if (!inHours) return "outside_hours";
  if (
    task.chosenDay &&
    ahead.some(
      ({ start }) => localDateKey(start, prefs.timeZone) !== task.chosenDay
    )
  ) {
    return "other_day";
  }
  const { deadline } = task;
  return deadline && ahead.some(({ end }) => end > deadline)
    ? "deadline"
    : null;
}

function toFrozenBlock(task: SchedulableTask): ScheduledBlock | null {
  if (!task.scheduledStart || !task.scheduledEnd) {
    return null;
  }

  return {
    taskId: task.id,
    title: task.title,
    start: task.scheduledStart,
    end: task.scheduledEnd,
    chunkIndex: 0,
    chunkCount: 1,
    energyRequired: task.energyRequired,
    contextTag: task.contextTag,
    isFrozen: true,
  };
}

/** Most extra passes one run spends making room for late tasks. */
const MAX_RELEASE_PASSES = 60;

export interface ScheduleInput {
  tasks: SchedulableTask[];
  busyBlocks: CalendarBusyBlock[];
  energyProfile: EnergyProfile;
  prefs: SchedulingPreferences;
  now: Date;
  /**
   * For runs nobody asked for: a task whose place still holds stays there and
   * is busy time for the rest. Left out, everything is laid out again.
   */
  keepPlaced?: boolean;
}

/** Tasks this run places that end up after their Deadline, or get no time. */
function lateIds(result: ScheduleResult): Set<string> {
  return new Set([
    ...(result.atRisk ?? []).map((task) => task.taskId),
    ...result.unscheduled
      .filter((task) => task.reason === "HARD_DEADLINE_MISSED")
      .map((task) => task.taskId),
  ]);
}

/** Most times a run takes places back that laying out again did not better. */
const MAX_HOLD_PASSES = 3;

export function scheduleTasks(input: ScheduleInput): ScheduleResult {
  const released = new Set<string>();
  const first = scheduleOnce(input, released);
  if (!input.keepPlaced) return first;
  let result = makeRoom(input, first, released);

  /* A place after the Deadline, or off the chosen day, is given up only for a
     better one. Laid out again and still late, the task goes back: moving it
     would gain nothing and take its room from others. */
  const held = new Set<string>();
  for (let i = 0; i < MAX_HOLD_PASSES; i++) {
    const back = input.tasks.filter((task) => {
      const why = result.rejected?.[task.id];
      return (
        !held.has(task.id) &&
        (why === "deadline" || why === "other_day") &&
        !task.hardDeadline &&
        !bettered(task, why, result, input.prefs.timeZone)
      );
    });
    if (!back.length) break;
    for (const task of back) held.add(task.id);
    result = scheduleOnce(input, released, held);
  }
  return result;
}

/** Whether the new blocks of a task meet what its old place did not. */
function bettered(
  task: SchedulableTask,
  why: "deadline" | "other_day",
  result: ScheduleResult,
  timeZone?: string
): boolean {
  const blocks = result.blocks.filter((block) => block.taskId === task.id);
  if (!blocks.length) return false;
  if (why === "other_day") {
    return blocks.every(
      (block) => localDateKey(block.start, timeZone) === task.chosenDay
    );
  }
  const due =
    task.chosenDay && timeZone
      ? onChosenDay({ ...task, chosenDay: task.chosenDay }, timeZone).deadline!
      : effectiveDeadline(task.deadline!, timeZone);
  return blocks.every((block) => block.end <= due);
}

/** Moves a few others out of the way of a task that would be late. */
function makeRoom(
  input: ScheduleInput,
  first: ScheduleResult,
  released: Set<string>
): ScheduleResult {
  let result = first;

  /* A task that would miss its Deadline only because others stay may move
     some of them: ones with no date of their own that start before it, and no
     more of them than it takes. */
  const byId = new Map(input.tasks.map((task) => [task.id, task]));
  const blockers = new Set(
    input.tasks.flatMap((task) => [
      ...(task.dependsOnId ? [task.dependsOnId] : []),
      ...(task.dependencyIds ?? []),
    ])
  );
  let passes = 0;
  const pass = (moved: string[]) => {
    passes += 1;
    return scheduleOnce(input, new Set([...released, ...moved]));
  };
  for (const lateId of lateIds(result)) {
    const late = byId.get(lateId);
    if (!late?.deadline || !lateIds(result).has(lateId)) continue;
    const due = effectiveDeadline(late.deadline, input.prefs.timeZone);
    const candidates = (result.keptIds ?? [])
      .map((id) => byId.get(id)!)
      .filter(
        (task) =>
          !task.deadline &&
          !task.chosenDay &&
          !blockers.has(task.id) &&
          task.scheduledStart &&
          task.scheduledStart > input.now &&
          task.scheduledStart < due
      )
      .sort(
        (a, b) => a.scheduledStart!.getTime() - b.scheduledStart!.getTime()
      );

    if (!candidates.length || passes >= MAX_RELEASE_PASSES) continue;
    // Late even with every one of them out of the way: nothing to look for.
    // Left out rather than laid out again: they come after a dated task anyway,
    // and placing them all would cost a whole run.
    const out = new Set(candidates.map((task) => task.id));
    passes += 1;
    const free = scheduleOnce(
      { ...input, tasks: input.tasks.filter((task) => !out.has(task.id)) },
      released
    );
    if (lateIds(free).has(lateId)) continue;

    // An answer saves this task and makes no other one late.
    const already = lateIds(result);
    const saves = (next: ScheduleResult) => {
      const late = lateIds(next);
      return !late.has(lateId) && [...late].every((id) => already.has(id));
    };

    const tried: string[] = [];
    let solved: ScheduleResult | null = null;
    for (const candidate of candidates) {
      if (passes >= MAX_RELEASE_PASSES) break;
      tried.push(candidate.id);
      const next = pass(tried);
      if (saves(next)) {
        solved = next;
        break;
      }
      // One that takes another task's room when moved stays where it is.
      if ([...lateIds(next)].some((id) => !already.has(id))) tried.pop();
    }
    if (!solved) continue;
    // Put back every one the late task turns out not to need.
    let needed = [...tried];
    for (const id of [...tried].reverse()) {
      if (passes >= MAX_RELEASE_PASSES) break;
      const without = needed.filter((other) => other !== id);
      const next = pass(without);
      if (saves(next)) {
        needed = without;
        solved = next;
      }
    }
    for (const id of needed) released.add(id);
    result = solved;
  }
  return result;
}

function scheduleOnce(
  input: ScheduleInput,
  released: ReadonlySet<string>,
  /** Keep these although they are late or off their chosen day. */
  held: ReadonlySet<string> = new Set()
): ScheduleResult {
  // Deterministic scheduling pass:
  // 1. Keep frozen task blocks as immutable busy time.
  // 2. Sort remaining tasks by dependency, priority, deadline pressure, age,
  //    and context tag for stable batching.
  // 3. Keep each visible task block at the user's estimate, split it into
  //    bounded chunks, and reserve the ADHD multiplier as invisible recovery
  //    space after the block. A 30-minute task therefore remains 30 minutes on
  //    the calendar instead of silently becoming 39 minutes.
  // 4. Walk work hours from `now`, skipping calendar/frozen/placed blocks,
  //    buffers, breaks, hard-stop time, and daily deep-work limits.
  // 5. Try energy-matched slots first, then gracefully fall back to any valid
  //    work slot so the planner reports capacity instead of silently failing.
  const assignedTasks = input.tasks
    .filter((task) => Boolean(task.assigneeId))
    .map((task) =>
      task.chosenDay && input.prefs.timeZone
        ? onChosenDay(
            { ...task, chosenDay: task.chosenDay },
            input.prefs.timeZone
          )
        : task.deadline
          ? {
              ...task,
              availableFrom: recurringOccurrenceStart(
                task,
                input.prefs.timeZone
              ),
              deadline: effectiveDeadline(task.deadline, input.prefs.timeZone),
            }
          : task
    );
  const frozenBlocks = assignedTasks
    .filter((task) => task.isFrozen)
    .map(toFrozenBlock)
    .filter((block): block is ScheduledBlock => block !== null);

  const occupied: OccupiedBlock[] = [
    ...input.busyBlocks.map((block) => ({
      id: block.id,
      title: block.title,
      start: block.start,
      end: block.end,
    })),
    ...frozenBlocks.map((block) => ({
      id: block.taskId,
      title: block.title,
      start: block.start,
      end: block.end,
    })),
  ];

  const atRisk: AtRiskTask[] = [];
  // Chosen days with no limit of their own: sliding past one is not late.
  const noLimit = new Set(
    input.tasks
      .filter((task) => task.chosenDay && !task.deadline)
      .map((task) => task.id)
  );
  const unscheduled: UnscheduledTask[] = input.tasks
    .filter((task) => !isDone(task) && !task.assigneeId)
    .map((task) => ({
      taskId: task.id,
      title: task.title,
      reason: "NO_ASSIGNEE",
    }));
  const unscheduledTaskIds = new Set<string>();
  for (const task of unscheduled) {
    unscheduledTaskIds.add(task.taskId);
  }
  const placedTaskEnds = new Map<string, Date>();
  const deepWorkByDay = new Map<string, number>();
  const blocks: ScheduledBlock[] = [];

  for (const block of frozenBlocks) {
    placedTaskEnds.set(block.taskId, block.end);
  }

  const candidateTasks = sortTasks(
    assignedTasks.filter((task) => !isDone(task) && !task.isFrozen),
    input.now
  );
  const planningHorizonEnd = addCalendarDays(
    input.now,
    input.prefs.searchDays ?? DEFAULT_SEARCH_DAYS
  );

  // Tasks something else waits for: moving one later in the day would move
  // whatever follows it, so the energy lean leaves them alone.
  const blockerIds = new Set(
    candidateTasks.flatMap((task) => [
      ...(task.dependsOnId ? [task.dependsOnId] : []),
      ...(task.dependencyIds ?? []),
    ])
  );

  const kept = new Set<string>();
  const rejected: Record<string, PlaceRefusal> = {};
  if (input.keepPlaced) {
    const taken: Array<{ start: Date; end: Date }> = [...occupied];
    const running = (task: SchedulableTask) =>
      (task.placed ?? []).some(
        (span) => span.start <= input.now && span.end > input.now
      );
    // What is going on right now first: nothing may take its place from it.
    for (const task of [
      ...candidateTasks.filter(running),
      ...candidateTasks.filter((task) => !running(task)),
    ]) {
      if (!task.placed?.length) continue;
      const ahead = task.placed.filter((span) => span.end > input.now);
      let refusal: PlaceRefusal | null = !ahead.length
        ? "passed"
        : released.has(task.id)
          ? "released"
          : running(task)
            ? null
            : misfit(task, ahead, input, taken, placedTaskEnds);
      /* A Deadline or a chosen day that is over cannot be saved by moving. */
      if (
        (refusal === "deadline" || refusal === "other_day") &&
        !task.hardDeadline &&
        (held.has(task.id) || isOver(task, input))
      ) {
        refusal = null;
      }
      if (refusal) {
        rejected[task.id] = refusal;
        continue;
      }
      kept.add(task.id);
      const chunks = splitTaskIntoChunks(task, input.prefs);
      for (const span of ahead) {
        taken.push(span);
        occupied.push({
          id: `${task.id}:${span.chunkIndex}`,
          title: task.title,
          start: span.start,
          end: addMinutes(
            span.end,
            chunks[span.chunkIndex]?.bufferAfterMinutes ?? 0
          ),
        });
        if (task.energyRequired === "HIGH") {
          const key = localDateKey(span.start, input.prefs.timeZone);
          deepWorkByDay.set(
            key,
            (deepWorkByDay.get(key) ?? 0) + minutesBetween(span.start, span.end)
          );
        }
      }
      placedTaskEnds.set(
        task.id,
        ahead.reduce(
          (latest, span) => (span.end > latest ? span.end : latest),
          ahead[0].end
        )
      );
    }
  }

  for (const task of candidateTasks) {
    if (kept.has(task.id)) continue;
    const availableFrom =
      task.availableFrom && task.availableFrom > input.now
        ? task.availableFrom
        : input.now;
    if (availableFrom > planningHorizonEnd) {
      unscheduled.push({
        taskId: task.id,
        title: task.title,
        reason: "BEFORE_EARLIEST_START",
      });
      unscheduledTaskIds.add(task.id);
      continue;
    }
    if (task.hardDeadline && task.deadline && availableFrom >= task.deadline) {
      unscheduled.push({
        taskId: task.id,
        title: task.title,
        reason: "DEADLINE_IMPOSSIBLE",
      });
      unscheduledTaskIds.add(task.id);
      continue;
    }
    const dependencyReadyAt = findDependencyReadyAt(
      task,
      placedTaskEnds,
      unscheduledTaskIds,
      availableFrom
    );

    if (!dependencyReadyAt) {
      unscheduled.push({
        taskId: task.id,
        title: task.title,
        reason: "DEPENDENCY_BLOCKED",
      });
      unscheduledTaskIds.add(task.id);
      continue;
    }

    const explicitDuration = task.estimatedMinutes ?? task.durationMinutes;
    if (explicitDuration != null && explicitDuration <= 0) {
      unscheduled.push({
        taskId: task.id,
        title: task.title,
        reason: "NO_DURATION",
      });
      unscheduledTaskIds.add(task.id);
      continue;
    }
    const duration = explicitDuration ?? DEFAULT_ESTIMATE_MINUTES;
    if (
      task.hardDeadline &&
      task.deadline &&
      addMinutes(dependencyReadyAt, duration) > task.deadline
    ) {
      unscheduled.push({
        taskId: task.id,
        title: task.title,
        reason: "DEADLINE_IMPOSSIBLE",
      });
      unscheduledTaskIds.add(task.id);
      continue;
    }

    const chunks = splitTaskIntoChunks(task, input.prefs);
    const taskBlocks: ScheduledBlock[] = [];
    const occupiedLengthBeforeTask = occupied.length;
    const deepWorkBeforeTask = new Map(deepWorkByDay);
    let cursor = dependencyReadyAt;
    let failedReason: UnscheduledTask["reason"] | null = null;
    let placedAfterDeadline = false;

    for (const chunk of chunks) {
      const strictSlot = findSlot(
        chunk,
        occupied,
        input.energyProfile,
        input.prefs,
        cursor,
        planningHorizonEnd,
        deepWorkByDay,
        true
      );
      const inOwnHours =
        strictSlot ??
        findSlot(
          chunk,
          occupied,
          input.energyProfile,
          input.prefs,
          cursor,
          planningHorizonEnd,
          deepWorkByDay,
          false
        );
      const inWholeDay = task.wholeDayScheduleId
        ? findSlot(
            {
              ...chunk,
              task: { ...task, scheduleId: task.wholeDayScheduleId },
            },
            occupied,
            input.energyProfile,
            input.prefs,
            cursor,
            planningHorizonEnd,
            deepWorkByDay,
            false
          )
        : null;
      const firstFitSlot =
        inWholeDay &&
        (!inOwnHours ||
          localDateKey(inWholeDay.start, input.prefs.timeZone) <
            localDateKey(inOwnHours.start, input.prefs.timeZone))
          ? inWholeDay
          : inOwnHours;
      const workScheduleSlot = leanTowardFocus(
        firstFitSlot,
        task,
        input.prefs,
        (earliest) =>
          findSlot(
            chunk,
            occupied,
            input.energyProfile,
            input.prefs,
            earliest,
            planningHorizonEnd,
            deepWorkByDay,
            true
          ) ??
          findSlot(
            chunk,
            occupied,
            input.energyProfile,
            input.prefs,
            earliest,
            planningHorizonEnd,
            deepWorkByDay,
            false
          ),
        cursor
      );
      // Only a task that is one block, has no hard deadline and blocks nothing.
      const energySlot =
        workScheduleSlot &&
        input.prefs.chronotype &&
        chunks.length === 1 &&
        !task.hardDeadline &&
        !blockerIds.has(task.id)
          ? leanTowardEnergy({
              firstFit: workScheduleSlot,
              energyRequired: task.energyRequired,
              chronotype: input.prefs.chronotype,
              timeZone:
                input.prefs.timeZone ??
                Intl.DateTimeFormat().resolvedOptions().timeZone,
              cursor,
              search: (earliest) =>
                findSlot(
                  chunk,
                  occupied,
                  input.energyProfile,
                  input.prefs,
                  earliest,
                  planningHorizonEnd,
                  deepWorkByDay,
                  false
                ),
            })
          : workScheduleSlot;
      const withinDeadline =
        energySlot ??
        findHardDeadlineOverflowSlot(
          chunk,
          occupied,
          input.energyProfile,
          input.prefs,
          cursor,
          planningHorizonEnd,
          deepWorkByDay
        );
      // A due date is not a hard stop: with no room before it the task still
      // gets the earliest slot there is, and is flagged instead of dropped.
      const afterDeadline =
        withinDeadline || !task.deadline || task.hardDeadline
          ? null
          : (findSlot(
              chunk,
              occupied,
              input.energyProfile,
              input.prefs,
              cursor,
              planningHorizonEnd,
              deepWorkByDay,
              false,
              false,
              false
            ) ??
            findSlot(
              chunk,
              occupied,
              input.energyProfile,
              input.prefs,
              cursor,
              planningHorizonEnd,
              deepWorkByDay,
              false,
              true,
              false
            ));
      const slot = withinDeadline ?? afterDeadline;
      if (afterDeadline) placedAfterDeadline = true;

      if (!slot) {
        if (task.hardDeadline && task.deadline) {
          failedReason = "HARD_DEADLINE_MISSED";
        } else {
          const slotWithoutEnergyLimits = findSlot(
            chunk,
            occupied,
            input.energyProfile,
            input.prefs,
            cursor,
            planningHorizonEnd,
            deepWorkByDay,
            false,
            true,
            false
          );
          failedReason = slotWithoutEnergyLimits
            ? "ENERGY_WINDOW_UNAVAILABLE"
            : "NO_WORKING_TIME";
        }
        break;
      }

      const block: ScheduledBlock = {
        taskId: task.id,
        title: task.title,
        start: slot.start,
        end: slot.end,
        chunkIndex: chunk.chunkIndex,
        chunkCount: chunk.chunkCount,
        energyRequired: task.energyRequired,
        contextTag: task.contextTag,
        isFrozen: false,
      };

      taskBlocks.push(block);
      occupied.push({
        id: `${task.id}:${chunk.chunkIndex}`,
        title: task.title,
        start: slot.start,
        end: addMinutes(slot.end, chunk.bufferAfterMinutes),
      });

      if (task.energyRequired === "HIGH") {
        const key = localDateKey(slot.start, input.prefs.timeZone);
        deepWorkByDay.set(
          key,
          (deepWorkByDay.get(key) ?? 0) + minutesBetween(slot.start, slot.end)
        );
      }

      cursor = addMinutes(
        slot.end,
        chunk.bufferAfterMinutes +
          (input.prefs.enableTaskBatching ? input.prefs.bufferMinutes : 0)
      );
    }

    if (failedReason) {
      occupied.length = occupiedLengthBeforeTask;
      deepWorkByDay.clear();
      for (const [key, value] of deepWorkBeforeTask) {
        deepWorkByDay.set(key, value);
      }
      unscheduled.push({
        taskId: task.id,
        title: task.title,
        reason: failedReason,
      });
      unscheduledTaskIds.add(task.id);
      continue;
    }

    blocks.push(...taskBlocks);
    if (placedAfterDeadline && task.deadline && !noLimit.has(task.id)) {
      atRisk.push({
        taskId: task.id,
        title: task.title,
        reason: "DEADLINE_AT_RISK",
        deadline: task.deadline,
      });
    }
    const latestEnd = taskBlocks.reduce(
      (latest, block) => (block.end > latest ? block.end : latest),
      taskBlocks[0]?.end ?? dependencyReadyAt
    );
    placedTaskEnds.set(task.id, latestEnd);
  }

  return {
    blocks,
    unscheduled,
    frozenBlocks,
    atRisk,
    ...(input.keepPlaced ? { keptIds: [...kept], rejected } : {}),
  };
}

export function rescheduleFromNow(input: {
  tasks: SchedulableTask[];
  busyBlocks: CalendarBusyBlock[];
  energyProfile: EnergyProfile;
  prefs: SchedulingPreferences;
  now: Date;
}): ScheduleResult {
  const pastBlocks: CalendarBusyBlock[] = input.tasks
    .filter(
      (task) =>
        task.scheduledStart &&
        task.scheduledEnd &&
        (task.isFrozen || task.scheduledEnd <= input.now)
    )
    .map((task) => ({
      id: task.id,
      title: task.title,
      start: task.scheduledStart!,
      end: task.scheduledEnd!,
      source: task.isFrozen ? "frozen" : "task",
    }));

  return scheduleTasks({
    ...input,
    busyBlocks: [...input.busyBlocks, ...pastBlocks],
    tasks: input.tasks.filter(
      (task) =>
        !task.scheduledEnd || task.scheduledEnd > input.now || task.isFrozen
    ),
  });
}
