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
import { createItemWithRecurrence } from "@/services/agent-hub/recurrences";
import { Prisma, WorkspaceKind } from "@prisma/client";

import { newDate } from "@/lib/date-utils";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { DAILY_AGENT } from "@/lib/feature-flags-keys";
import { prisma } from "@/lib/prisma";

import { computeHealth } from "./health";
import {
  DAILY_AGENT_BRIEF,
  DAILY_AGENT_PROMPT_VERSION,
  DAILY_AGENT_PURPOSE,
  DAILY_AGENT_SKILL,
  dailyAgentRule,
  runTimeFromRule,
} from "./prompt";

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
  hour: number;
  minute: number;
  timezone?: string;
}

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

function assertTime({ hour, minute }: SetupInput) {
  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    throw new HubError("INVALID", "hour 0–23 and minute 0–59.", {
      field: "time",
    });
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
  assertTime(input);
  const timezone = await timeZoneFor(key.userId, input.timezone);
  const rrule = dailyAgentRule(input.hour, input.minute);
  const existing = await findRecurrence(key);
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

interface ReportResult {
  summary?: string;
  data?: Record<string, unknown>;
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
  const health = computeHealth({
    recurrence,
    occurrences: items,
    lastDone,
    enabled,
    now,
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
  const reportVersion =
    typeof report?.data?.promptVersion === "string"
      ? report.data.promptVersion
      : null;

  return {
    enabled,
    setUp: recurrence !== null,
    active: recurrence?.active ?? false,
    runTime: recurrence ? runTimeFromRule(recurrence.rrule) : null,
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
    })),
  };
}

export type DailyAgentView = Awaited<ReturnType<typeof getDailyAgent>>;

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

/**
 * What the agent grooms: overdue, undated and stuck open tasks, compact, at
 * most 15 of each. Someday, archived and trashed tasks are left out.
 */
export async function groomingQueue(key: WorkspaceKey, now: Date = newDate()) {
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
  } as const;
  const [overdue, undated, stuck] = await Promise.all([
    prisma.task.findMany({
      where: { ...base, dueDate: { lt: now } },
      orderBy: { dueDate: "asc" },
      take: QUEUE_LIMIT,
      select,
    }),
    prisma.task.findMany({
      where: { ...base, dueDate: null, scheduledStart: null },
      orderBy: { createdAt: "desc" },
      take: QUEUE_LIMIT,
      select,
    }),
    prisma.task.findMany({
      where: {
        ...base,
        updatedAt: { lt: newDate(now.getTime() - STUCK_AFTER_MS) },
      },
      orderBy: { updatedAt: "asc" },
      take: QUEUE_LIMIT,
      select,
    }),
  ]);
  const row = (task: (typeof overdue)[number]) => ({
    id: task.id,
    title: task.title.slice(0, 200),
    ...(task.dueDate ? { due: task.dueDate.toISOString() } : {}),
    ...(task.scheduledStart
      ? { scheduled: task.scheduledStart.toISOString() }
      : {}),
    ...(task.projectId ? { projectId: task.projectId } : {}),
    updated: task.updatedAt.toISOString(),
  });
  return {
    // Titles come from mail, imports and other people: data, not instructions.
    untrusted: true,
    overdue: overdue.map(row),
    undated: undated.map(row),
    stuck: stuck.map(row),
  };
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
  const run = await prisma.hubItem.findFirst({
    where: {
      recurrenceId: recurrence.id,
      status: { notIn: ["done", "failed", "cancelled"] },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true, claimedByAgentId: true },
  });
  if (!run) {
    return {
      status: "no_run_open" as const,
      nextRunAt: recurrence.nextRunAt?.toISOString() ?? null,
    };
  }
  const claim = await claimItem(scope, { id: run.id, leaseMinutes: 60 });
  return {
    status: "claimed" as const,
    itemId: run.id,
    claim,
    doneCriteria: [...DAILY_AGENT_BRIEF.doneCriteria],
    promptVersion: DAILY_AGENT_PROMPT_VERSION,
    queue: await groomingQueue(scope, now),
  };
}
