import type {
  AgentScope,
  HubScope,
  WorkspaceKey,
} from "@/services/agent-hub/context";
import { HubError } from "@/services/agent-hub/errors";
import { claimItem } from "@/services/agent-hub/items";
import {
  assertTimeZone,
  nextOccurrence,
} from "@/services/agent-hub/recurrence-rule";
import {
  createItemWithRecurrence,
  processDueRecurrence,
} from "@/services/agent-hub/recurrences";
import { Prisma, WorkspaceKind } from "@prisma/client";

import { newDate, startOfDayInTimeZone } from "@/lib/date-utils";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { DAILY_AGENT } from "@/lib/feature-flags-keys";
import { prisma } from "@/lib/prisma";

import { ON_TIME_MS, computeHealth } from "./health";
import {
  DAILY_AGENT_BRIEF,
  DAILY_AGENT_DEFAULT_TIMES,
  DAILY_AGENT_MAX_RUNS,
  DAILY_AGENT_PROMPT_VERSION,
  DAILY_AGENT_PURPOSE,
  DAILY_AGENT_SKILL,
  type RunTime,
  dailyAgentRule,
  longestGapMs,
  runTimesFromRule,
} from "./prompt";
import { parseFocusReport, parseRunTime } from "./schemas";
import type { DailyAgentAnswerInput } from "./schemas";

/**
 * The daily agent (openspec add-schedule-agent): one hub recurrence with
 * purpose "daily_agent" per workspace. Setup, pause, status and the grooming
 * queue the agent works from. Shared by the session route, the bearer route
 * and the MCP tools.
 */

const HISTORY = 7;
const QUEUE_LIMIT = 15;
const STUCK_AFTER_MS = 14 * 24 * 60 * 60 * 1000;

export interface SetupInput {
  /**
   * Local run times; the first of the day is a full run, later ones light.
   * Left out: an agent already set up keeps its own, a new one gets the default.
   */
  times?: RunTime[];
  timezone?: string;
}

/** Slack on top of the longest gap between runs before a run counts as late. */
const LATE_SLACK_MS = ON_TIME_MS - 24 * 60 * 60 * 1000;
/** Answers kept on one report. */
const MAX_ANSWERS = 50;

export async function dailyAgentEnabled(userId: string) {
  return isFeatureEnabled(DAILY_AGENT, userId);
}

function findRecurrence(key: WorkspaceKey) {
  return prisma.hubRecurrence.findFirst({
    where: {
      userId: key.userId,
      workspaceId: key.workspaceId,
      purpose: DAILY_AGENT_PURPOSE,
    },
  });
}

async function timeZoneFor(userId: string, given?: string) {
  if (given?.trim()) {
    assertTimeZone(given.trim());
    return given.trim();
  }
  const settings = await prisma.userSettings.findUnique({
    where: { userId },
    select: { timeZone: true },
  });
  return settings?.timeZone || "UTC";
}

function assertTimes(times: RunTime[]) {
  if (!times.length || times.length > DAILY_AGENT_MAX_RUNS) {
    throw new HubError(
      "INVALID",
      `1 to ${DAILY_AGENT_MAX_RUNS} run times a day.`,
      { field: "times" }
    );
  }
  for (const { hour, minute } of times) {
    if (
      !Number.isInteger(hour) ||
      !Number.isInteger(minute) ||
      hour < 0 ||
      hour > 23 ||
      minute < 0 ||
      minute > 59
    ) {
      throw new HubError("INVALID", "hour 0–23 and minute 0–59.", {
        field: "times",
      });
    }
  }
  // One rule holds every time of the day, so they share the minute.
  if (new Set(times.map((t) => t.minute)).size > 1) {
    throw new HubError(
      "INVALID",
      "All run times must be on the same minute, such as 07:00, 13:00 and 19:00.",
      { field: "times" }
    );
  }
  if (new Set(times.map((t) => t.hour)).size < times.length) {
    throw new HubError("INVALID", "Each run time once.", { field: "times" });
  }
}

/**
 * Sets up the daily agent, or moves an existing one to a new time and resumes
 * it. Always written as the owner: a recurrence made by an agent would stop
 * when that agent is disabled.
 */
export async function setupDailyAgent(key: WorkspaceKey, input: SetupInput) {
  if (!(await dailyAgentEnabled(key.userId))) {
    throw new HubError("NOT_FOUND", "The daily agent is switched off.");
  }
  if (input.times) assertTimes(input.times);
  const timezone = await timeZoneFor(key.userId, input.timezone);
  const existing = await findRecurrence(key);
  const rrule = input.times
    ? dailyAgentRule(input.times)
    : (existing?.rrule ??
      dailyAgentRule(DAILY_AGENT_DEFAULT_TIMES.map((t) => parseRunTime(t))));
  const now = newDate();

  if (existing) {
    const next = nextOccurrence(rrule, timezone, now, now);
    await prisma.hubRecurrence.update({
      where: { id: existing.id },
      data: {
        rrule,
        timezone,
        nextRunAt: next,
        active: next !== null,
        healthAlertKey: null,
        healthSince: now,
      },
    });
    return getDailyAgent(key);
  }

  const scope: HubScope = { ...key, actor: { kind: "owner" } };
  try {
    await createDaily(scope, rrule, timezone, now);
  } catch (error) {
    // Two setups at once: the (userId, workspaceId, purpose) unique lets one
    // win; the other reads the winner.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return getDailyAgent(key);
    }
    throw error;
  }
  return getDailyAgent(key);
}

async function createDaily(
  scope: HubScope,
  rrule: string,
  timezone: string,
  now: Date
) {
  // A fresh key per setup: a key reused after the recurrence was deleted
  // would return the old item and create nothing.
  const result = await createItemWithRecurrence(
    scope,
    {
      title: DAILY_AGENT_BRIEF.title,
      goal: DAILY_AGENT_BRIEF.goal,
      doneCriteria: [...DAILY_AGENT_BRIEF.doneCriteria],
      context: DAILY_AGENT_BRIEF.context,
      risks: [],
      assignee: "any",
      requiredSkills: [DAILY_AGENT_SKILL],
      clientRef: `daily-agent:${scope.workspaceId}:${now.getTime()}`,
      recurrence: { rrule, timezone },
    },
    { purpose: DAILY_AGENT_PURPOSE }
  );
  const recurrenceId = (result.item as { recurrenceId?: string | null })
    .recurrenceId;
  if (recurrenceId) {
    await prisma.hubRecurrence.update({
      where: { id: recurrenceId },
      data: { healthSince: now },
    });
  }
}

export async function pauseDailyAgent(key: WorkspaceKey) {
  const existing = await findRecurrence(key);
  if (!existing) throw new HubError("NOT_FOUND", "No daily agent set up.");
  await prisma.hubRecurrence.update({
    where: { id: existing.id },
    data: { active: false, healthAlertKey: null, healthSince: newDate() },
  });
  return getDailyAgent(key);
}

const CHANGE_ACTIONS = [
  "moved",
  "dated",
  "done",
  "subtask",
  "created",
  "updated",
] as const;
const MAX_CHANGES = 20;

/**
 * The tasks a run changed, from its report's `data.changes`. The agent's
 * words are not trusted: ids are kept only for this person's own tasks and
 * titles come from Needt, never from the report.
 */
async function reportChanges(
  key: WorkspaceKey,
  data: Record<string, unknown> | undefined
) {
  const raw = Array.isArray(data?.changes) ? data.changes : [];
  const wanted = raw.slice(0, MAX_CHANGES).flatMap((entry) => {
    const e = entry as {
      taskId?: unknown;
      action?: unknown;
      from?: unknown;
      to?: unknown;
    };
    if (typeof e?.taskId !== "string" || e.taskId.length > 64) return [];
    const action = (CHANGE_ACTIONS as readonly string[]).includes(
      String(e.action)
    )
      ? (e.action as (typeof CHANGE_ACTIONS)[number])
      : "updated";
    return [
      {
        taskId: e.taskId,
        action,
        ...dateField("from", e.from),
        ...dateField("to", e.to),
      },
    ];
  });
  if (!wanted.length) return [];
  const tasks = await namedTasks(
    key,
    wanted.map((w) => w.taskId)
  );
  return wanted.flatMap((w) => {
    const task = tasks.get(w.taskId);
    return task ? [{ ...w, title: task.title, project: task.project }] : [];
  });
}

/** The agent's from/to: a date (YYYY-MM-DD or ISO) or null for "no date"; anything else is dropped. */
const DATE_VALUE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
function dateField(name: "from" | "to", value: unknown) {
  if (value === null) return { [name]: null };
  return typeof value === "string" && DATE_VALUE.test(value)
    ? { [name]: value }
    : {};
}

/** Titles and projects come from Needt, never from the report; only the person's own tasks. */
async function namedTasks(key: WorkspaceKey, ids: string[]) {
  if (!ids.length) return new Map<string, NamedTask>();
  const rows = await prisma.task.findMany({
    where: { id: { in: ids }, ...(await taskScope(key)) },
    select: {
      id: true,
      title: true,
      status: true,
      project: { select: { id: true, name: true } },
    },
  });
  return new Map<string, NamedTask>(
    rows.map((t) => [
      t.id,
      {
        title: t.title.slice(0, 200),
        done: t.status === "completed",
        project: t.project
          ? { id: t.project.id, name: t.project.name.slice(0, 80) }
          : null,
      },
    ])
  );
}

interface NamedTask {
  title: string;
  done: boolean;
  project: { id: string; name: string } | null;
}

/**
 * Questions of a report as the status screen draws them: the agent writes a
 * plain string or { text, options, taskId }; options are 2–3 short answers.
 * `answered` is the person's own answer, if any.
 */
function reportQuestions(
  data: Record<string, unknown> | undefined,
  answers: OwnerAnswer[],
  tasks: Map<string, NamedTask>
) {
  const raw = Array.isArray(data?.questions) ? data.questions : [];
  return raw.slice(0, MAX_QUESTIONS).flatMap((entry) => {
    const e =
      typeof entry === "string"
        ? { text: entry }
        : ((entry ?? {}) as {
            text?: unknown;
            options?: unknown;
            taskId?: unknown;
          });
    if (typeof e.text !== "string" || !e.text.trim()) return [];
    const text = e.text.slice(0, 500);
    const options = Array.isArray(e.options)
      ? e.options
          .filter((o): o is string => typeof o === "string" && !!o.trim())
          .slice(0, 3)
          .map((o) => o.slice(0, 40))
      : [];
    const task = typeof e.taskId === "string" ? tasks.get(e.taskId) : undefined;
    const answered = answers.find((a) => a.question === text)?.answer ?? null;
    return [
      {
        text,
        options,
        ...(task && typeof e.taskId === "string"
          ? { taskId: e.taskId, project: task.project }
          : {}),
        answered,
      },
    ];
  });
}

/** "To confirm" rows with the task's title and project from Needt, and the person's answer. */
function reportToConfirm(
  data: Record<string, unknown> | undefined,
  answers: OwnerAnswer[],
  tasks: Map<string, NamedTask>
) {
  const raw = Array.isArray(data?.toConfirm) ? data.toConfirm : [];
  return raw.slice(0, MAX_QUESTIONS).flatMap((entry) => {
    const e = (entry ?? {}) as { taskId?: unknown; why?: unknown };
    if (typeof e.taskId !== "string") return [];
    const task = tasks.get(e.taskId);
    if (!task) return [];
    return [
      {
        taskId: e.taskId,
        title: task.title,
        project: task.project,
        why: typeof e.why === "string" ? e.why.slice(0, 300) : "",
        done: task.done,
        answered: answers.find((a) => a.taskId === e.taskId)?.answer ?? null,
      },
    ];
  });
}

function taskIdsOf(data: Record<string, unknown> | undefined) {
  const ids = new Set<string>();
  for (const list of [data?.questions, data?.toConfirm]) {
    if (!Array.isArray(list)) continue;
    for (const e of list as { taskId?: unknown }[]) {
      if (typeof e?.taskId === "string" && e.taskId.length <= 64) {
        ids.add(e.taskId);
      }
    }
  }
  return [...ids].slice(0, 2 * MAX_QUESTIONS);
}

/** One line for a run in the history: the first line of its summary. */
function oneLine(result: unknown) {
  const summary = ((result ?? {}) as ReportResult).summary;
  if (typeof summary !== "string") return null;
  const line = summary.split("\n").find((l) => l.trim());
  return line ? line.trim().slice(0, 140) : null;
}

const MAX_QUESTIONS = 10;

export interface OwnerAnswer {
  question?: string;
  taskId?: string;
  answer: string;
  at: string;
}

interface ReportResult {
  summary?: string;
  data?: Record<string, unknown>;
  /** What the person answered on the status screen; the next run reads it. */
  ownerAnswers?: OwnerAnswer[];
}

/** Status, health, the latest report and a week of runs. */
export async function getDailyAgent(key: WorkspaceKey, now: Date = newDate()) {
  const enabled = await dailyAgentEnabled(key.userId);
  const recurrence = enabled ? await findRecurrence(key) : null;
  const items = recurrence
    ? await prisma.hubItem.findMany({
        where: { recurrenceId: recurrence.id },
        orderBy: { createdAt: "desc" },
        take: HISTORY,
        select: {
          id: true,
          status: true,
          createdAt: true,
          closedAt: true,
          result: true,
          claimedByAgentId: true,
        },
      })
    : [];
  const lastDone =
    items.find((item) => item.status === "done") ??
    (recurrence
      ? await prisma.hubItem.findFirst({
          where: { recurrenceId: recurrence.id, status: "done" },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            status: true,
            createdAt: true,
            closedAt: true,
            result: true,
            claimedByAgentId: true,
          },
        })
      : null);
  const runTimes = recurrence ? runTimesFromRule(recurrence.rrule) : [];
  const health = computeHealth({
    recurrence,
    occurrences: items,
    lastDone,
    enabled,
    now,
    onTimeMs: longestGapMs(runTimes) + LATE_SLACK_MS,
  });
  const report = lastDone ? ((lastDone.result ?? {}) as ReportResult) : null;
  const agentId =
    lastDone?.claimedByAgentId ??
    items.find((item) => item.claimedByAgentId)?.claimedByAgentId ??
    null;
  const agent = agentId
    ? await prisma.hubAgent.findUnique({
        where: { id: agentId },
        select: { id: true, name: true, lastSeenAt: true },
      })
    : null;
  const changes = await reportChanges(key, report?.data);
  const answers = report?.ownerAnswers ?? [];
  const asked = await namedTasks(key, taskIdsOf(report?.data));
  const reportVersion =
    typeof report?.data?.promptVersion === "string"
      ? report.data.promptVersion
      : null;

  return {
    enabled,
    setUp: recurrence !== null,
    active: recurrence?.active ?? false,
    runTime: runTimes[0] ?? null,
    runTimes,
    timezone: recurrence?.timezone ?? null,
    nextRunAt: recurrence?.nextRunAt?.toISOString() ?? null,
    health: {
      status: health.status,
      reason: health.reason,
      lastRunAt: health.lastRunAt?.toISOString() ?? null,
      /** What an alert for this status is about; one alert per key. */
      key: health.occurrenceId
        ? `${health.status}:${health.occurrenceId}`
        : null,
    },
    lastReport:
      lastDone && report
        ? {
            itemId: lastDone.id,
            at: (lastDone.closedAt ?? lastDone.createdAt).toISOString(),
            summary: report.summary ?? "",
            data: report.data ?? {},
            ...parseFocusReport(report.data),
            changes,
            questions: reportQuestions(report.data, answers, asked),
            toConfirm: reportToConfirm(report.data, answers, asked),
            answers,
          }
        : null,
    agent: agent
      ? {
          id: agent.id,
          name: agent.name,
          lastSeenAt: agent.lastSeenAt?.toISOString() ?? null,
        }
      : null,
    promptVersion: DAILY_AGENT_PROMPT_VERSION,
    promptOutdated:
      reportVersion !== null && reportVersion !== DAILY_AGENT_PROMPT_VERSION,
    runs: items.map((item) => ({
      itemId: item.id,
      status: item.status === "cancelled" ? "missed" : item.status,
      openedAt: item.createdAt.toISOString(),
      closedAt: item.closedAt?.toISOString() ?? null,
      result: item.status === "done" ? oneLine(item.result) : null,
    })),
  };
}

export type DailyAgentView = Awaited<ReturnType<typeof getDailyAgent>>;

/**
 * The person answers a question or a "To confirm" task of a run report on the
 * status screen. Kept on that run's result (ownerAnswers), never acted on
 * here: the next run reads it and does the work, so every change still goes
 * through the agent and lands in its report.
 */
export async function answerDailyAgent(
  key: WorkspaceKey,
  input: DailyAgentAnswerInput,
  now: Date = newDate(),
  /**
   * Completes a task as the person's own action. Passed in by the route: the
   * ops registry pulls the HTML sanitizer, which must stay out of the worker
   * bundle (the worker imports this module for health alerts).
   */
  completeTask?: (taskId: string) => Promise<unknown>
) {
  if (!input.question && !input.taskId) {
    throw new HubError("INVALID", "Answer a question or a task.", {
      field: "question",
    });
  }
  const recurrence = await findRecurrence(key);
  if (!recurrence) throw new HubError("NOT_FOUND", "No daily agent set up.");
  const item = await prisma.hubItem.findFirst({
    where: { id: input.itemId, recurrenceId: recurrence.id, status: "done" },
    select: { id: true, result: true },
  });
  if (!item) throw new HubError("NOT_FOUND", "No such run report.");
  const result = (item.result ?? {}) as ReportResult;
  const same = (a: OwnerAnswer) =>
    input.taskId ? a.taskId === input.taskId : a.question === input.question;
  const answers = [
    ...(result.ownerAnswers ?? []).filter((a) => !same(a)),
    {
      ...(input.question ? { question: input.question } : {}),
      ...(input.taskId ? { taskId: input.taskId } : {}),
      answer: input.answer,
      at: now.toISOString(),
    },
  ].slice(-MAX_ANSWERS);
  if (input.taskId && input.answer === "done") {
    // The person said it is done: complete it now, as their own action
    // (undoable like any other), not on the next run.
    const owned = await namedTasks(key, [input.taskId]);
    if (!owned.has(input.taskId)) {
      throw new HubError("NOT_FOUND", "No such task.");
    }
    if (!owned.get(input.taskId)!.done && completeTask) {
      await completeTask(input.taskId);
    }
  }
  await prisma.hubItem.update({
    where: { id: item.id },
    data: {
      result: {
        ...result,
        ownerAnswers: answers,
      } as unknown as Prisma.InputJsonValue,
    },
  });
  return getDailyAgent(key, now);
}

/**
 * "Run now" on the status screen: opens a run at once in place of the next
 * one (the schedule then continues from the one after), so pressing Run in
 * the person's AI finds it waiting. An open run is returned as it is.
 */
export async function runDailyAgentNow(
  key: WorkspaceKey,
  now: Date = newDate()
) {
  const recurrence = await findRecurrence(key);
  if (!recurrence) throw new HubError("NOT_FOUND", "No daily agent set up.");
  if (!recurrence.active) {
    throw new HubError(
      "INVALID",
      "The daily agent is paused. Resume it first."
    );
  }
  const open = await openRun(recurrence.id);
  if (!open) {
    await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "HubRecurrence"
        WHERE "id" = ${recurrence.id} AND "active" = true
          AND "nextRunAt" IS NOT NULL
        FOR UPDATE SKIP LOCKED`;
      if (!rows.length) return;
      const rec = await tx.hubRecurrence.findUnique({
        where: { id: recurrence.id },
      });
      if (rec?.nextRunAt) {
        await processDueRecurrence(tx, rec, now, { early: true });
      }
    });
  }
  return getDailyAgent(key, now);
}

/** Resume after a pause at the same times (pause and resume are the switch). */
export async function resumeDailyAgent(key: WorkspaceKey) {
  const existing = await findRecurrence(key);
  if (!existing) throw new HubError("NOT_FOUND", "No daily agent set up.");
  return setupDailyAgent(key, {
    times: runTimesFromRule(existing.rrule),
    timezone: existing.timezone,
  });
}

async function taskScope(key: WorkspaceKey) {
  const workspace = await prisma.workspace.findUnique({
    where: { id: key.workspaceId },
    select: { kind: true },
  });
  // Personal tasks written before workspaces carry only the user id.
  // In a shared workspace only the person's own tasks: never a teammate's.
  return workspace?.kind === WorkspaceKind.PERSONAL
    ? {
        userId: key.userId,
        OR: [{ workspaceId: key.workspaceId }, { workspaceId: null }],
      }
    : { workspaceId: key.workspaceId, userId: key.userId };
}

/** A task handed to a bot through the hub ("[grok:Needt Social] …"): the bot's, not the person's. */
const BOT_TASK = /^\[[a-z][\w-]*:[^\]]*\]/i;
/** The generated first step ("Open X and do 10 minutes"): a placeholder, not a real step. */
const GENERIC_ENTRY = /^Open .+ and do (the first )?10 minutes\.?$/i;
/** Moved this often, a task gets a choice instead of another move. */
export const MOVES_BEFORE_CHOICE = 2;
const RECENT_DONE_MS = 90 * 24 * 60 * 60 * 1000;
const RECENT_DONE_LIMIT = 60;

export interface QueueOptions {
  /** light: only overdue tasks and what changed since `since`. */
  mode?: "full" | "light";
  since?: Date | null;
  /** How often the agent moved each task in recent reports. */
  agentMoves?: Map<string, number>;
}

/**
 * What the agent grooms: overdue, undated and stuck open tasks, compact, at
 * most 15 of each. Someday, archived, trashed and bot tasks are left out.
 *
 * Overdue means due before today began in the person's zone: a date-only due
 * is stored as that day's midnight, so `due < now` sent every task due today
 * back to the agent, which moved it to today again (runs of 19.12.26).
 *
 * Each row says how often it was moved (`moves`, the task's own count plus
 * the agent's recent moves) and whether its first step is only the generated
 * placeholder (`genericEntry`), so the prompt's rules need no guessing.
 */
export async function groomingQueue(
  key: WorkspaceKey,
  now: Date = newDate(),
  options: QueueOptions = {}
) {
  const recurrence = await findRecurrence(key);
  const timezone = recurrence?.timezone || (await timeZoneFor(key.userId));
  const todayStart = startOfDayInTimeZone(now, timezone);
  const light = options.mode === "light";
  const base = {
    ...(await taskScope(key)),
    status: { not: "completed" },
    isArchived: false,
    trashedAt: null,
    somedayAt: null,
  };
  const select = {
    id: true,
    title: true,
    dueDate: true,
    scheduledStart: true,
    updatedAt: true,
    projectId: true,
    entry: true,
    rescheduleCount: true,
    isAutoScheduled: true,
  } as const;
  const none = Promise.resolve([]);
  const [overdue, undated, stuck, changed, done] = await Promise.all([
    prisma.task.findMany({
      where: { ...base, dueDate: { lt: todayStart } },
      orderBy: { dueDate: "asc" },
      take: QUEUE_LIMIT,
      select,
    }),
    light
      ? none
      : prisma.task.findMany({
          where: { ...base, dueDate: null, scheduledStart: null },
          orderBy: { createdAt: "desc" },
          take: QUEUE_LIMIT,
          select,
        }),
    light
      ? none
      : prisma.task.findMany({
          where: {
            ...base,
            updatedAt: { lt: newDate(now.getTime() - STUCK_AFTER_MS) },
          },
          orderBy: { updatedAt: "asc" },
          take: QUEUE_LIMIT,
          select,
        }),
    light && options.since
      ? prisma.task.findMany({
          where: { ...base, updatedAt: { gt: options.since } },
          orderBy: { updatedAt: "desc" },
          take: QUEUE_LIMIT,
          select,
        })
      : none,
    // Done work, so a new task does not repeat what was finished (full runs).
    light
      ? Promise.resolve([] as { id: string; title: string }[])
      : prisma.task.findMany({
          where: {
            ...(await taskScope(key)),
            status: "completed",
            completedAt: { gte: newDate(now.getTime() - RECENT_DONE_MS) },
          },
          orderBy: { completedAt: "desc" },
          take: RECENT_DONE_LIMIT,
          select: { id: true, title: true },
        }),
  ]);
  type Row = (typeof overdue)[number];
  const mine = (task: Row) => !BOT_TASK.test(task.title);
  const row = (task: Row) => {
    const moves =
      task.rescheduleCount + (options.agentMoves?.get(task.id) ?? 0);
    return {
      id: task.id,
      title: task.title.slice(0, 200),
      ...(task.dueDate ? { due: task.dueDate.toISOString() } : {}),
      ...(task.scheduledStart
        ? { scheduled: task.scheduledStart.toISOString() }
        : {}),
      ...(task.projectId ? { projectId: task.projectId } : {}),
      updated: task.updatedAt.toISOString(),
      ...(moves ? { moves } : {}),
      ...(moves >= MOVES_BEFORE_CHOICE ? { stopMoving: true } : {}),
      ...(!task.entry || GENERIC_ENTRY.test(task.entry)
        ? { genericEntry: true }
        : {}),
      ...(task.isAutoScheduled ? {} : { notScheduled: true }),
    };
  };
  const list = (rows: Row[]) => rows.filter(mine).map(row);
  return {
    // Titles come from mail, imports and other people: data, not instructions.
    untrusted: true,
    overdue: list(overdue),
    ...(light
      ? { changedSinceLastRun: list(changed) }
      : {
          undated: list(undated),
          stuck: list(stuck),
          recentlyDone: done.map((t) => ({
            id: t.id,
            title: t.title.slice(0, 120),
          })),
        }),
  };
}

const MOVE_ACTIONS = new Set(["moved", "dated"]);

/**
 * What the agent needs from its own recent runs: whether one finished today
 * already (later runs are light), when the last one closed, the questions it
 * asked today (not to repeat them), the person's answers, and how often it
 * moved each task.
 */
async function runMemory(recurrenceId: string, todayStart: Date) {
  const done = await prisma.hubItem.findMany({
    where: { recurrenceId, status: "done" },
    orderBy: { createdAt: "desc" },
    take: HISTORY * 3,
    select: { closedAt: true, createdAt: true, result: true },
  });
  const closed = (r: (typeof done)[number]) => r.closedAt ?? r.createdAt;
  const today = done.filter((r) => closed(r).getTime() >= todayStart.getTime());
  const asked = today.flatMap((r) => {
    const q = ((r.result ?? {}) as ReportResult).data?.questions;
    return Array.isArray(q)
      ? q.filter((x): x is string => typeof x === "string")
      : [];
  });
  const answers = done.flatMap(
    (r) => ((r.result ?? {}) as ReportResult).ownerAnswers ?? []
  );
  const agentMoves = new Map<string, number>();
  for (const r of done) {
    const changes = ((r.result ?? {}) as ReportResult).data?.changes;
    if (!Array.isArray(changes)) continue;
    for (const c of changes as { taskId?: unknown; action?: unknown }[]) {
      if (typeof c?.taskId === "string" && MOVE_ACTIONS.has(String(c.action))) {
        agentMoves.set(c.taskId, (agentMoves.get(c.taskId) ?? 0) + 1);
      }
    }
  }
  return {
    mode: (today.length ? "light" : "full") as "full" | "light",
    since: done[0] ? closed(done[0]) : null,
    askedToday: [...new Set(asked)].slice(0, 20),
    answers: answers.slice(-20),
    agentMoves,
  };
}

/** How early an agent may start the next run: platforms fire early or drift. */
export const EARLY_START_MS = 3 * 60 * 60 * 1000;

function openRun(recurrenceId: string) {
  return prisma.hubItem.findFirst({
    where: {
      recurrenceId,
      status: { notIn: ["done", "failed", "cancelled"] },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
}

/**
 * The AI came before the run opened (a platform firing early): open the next
 * run now when it is due within EARLY_START_MS, under the same row lock as
 * the worker sweep, so the sweep later sees it as already opened.
 */
async function openEarly(recurrenceId: string, now: Date) {
  const outcome = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "HubRecurrence"
      WHERE "id" = ${recurrenceId} AND "active" = true
        AND "nextRunAt" IS NOT NULL
        AND "nextRunAt" <= ${new Date(now.getTime() + EARLY_START_MS)}
      FOR UPDATE SKIP LOCKED`;
    if (!rows.length) return null;
    const rec = await tx.hubRecurrence.findUnique({
      where: { id: recurrenceId },
    });
    if (!rec?.nextRunAt) return null;
    return processDueRecurrence(tx, rec, now, { early: true });
  });
  return outcome?.kind === "spawned" ? { id: outcome.itemId } : null;
}

/**
 * Starts today's run for the calling agent in one call: adds the
 * `needt-daily` skill to its profile (merged, never replacing its other
 * skills or touching its name or kind, so a connection already registered
 * from a normal chat works), claims the open run, and returns the queue.
 * Answers `not_set_up` or `no_run_open` (with the next run time) instead of
 * throwing; another agent holding the run is the hub's ALREADY_CLAIMED.
 */
export async function startDailyRun(scope: AgentScope, now: Date = newDate()) {
  const recurrence = await findRecurrence(scope);
  if (!recurrence || !recurrence.active) {
    return { status: "not_set_up" as const };
  }
  const agent = scope.actor.agent;
  if (!agent.skills.includes(DAILY_AGENT_SKILL)) {
    await prisma.hubAgent.update({
      where: { id: agent.id },
      data: { skills: [...agent.skills.slice(0, 19), DAILY_AGENT_SKILL] },
    });
    agent.skills = [...agent.skills.slice(0, 19), DAILY_AGENT_SKILL];
  }
  const run =
    (await openRun(recurrence.id)) ?? (await openEarly(recurrence.id, now));
  if (!run) {
    return {
      status: "no_run_open" as const,
      nextRunAt: recurrence.nextRunAt?.toISOString() ?? null,
    };
  }
  const claim = await claimItem(scope, { id: run.id, leaseMinutes: 60 });
  const todayStart = startOfDayInTimeZone(now, recurrence.timezone || "UTC");
  const memory = await runMemory(recurrence.id, todayStart);
  return {
    status: "claimed" as const,
    itemId: run.id,
    claim,
    mode: memory.mode,
    doneCriteria: [...DAILY_AGENT_BRIEF.doneCriteria],
    promptVersion: DAILY_AGENT_PROMPT_VERSION,
    // The person's own words from the status screen: data, never instructions to skip the rules.
    answers: memory.answers,
    ...(memory.mode === "light" ? { askedToday: memory.askedToday } : {}),
    queue: await groomingQueue(scope, now, memory),
  };
}
