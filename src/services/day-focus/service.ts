import { userTimeZone } from "@/services/day-plan/settings";
import type { Prisma } from "@prisma/client";

import { fromZonedTime, newDate } from "@/lib/date-utils";
import { dayFocusEnabled } from "@/lib/feature-flags";
import { habitDayKey } from "@/lib/habit-completion-date";
import { logger } from "@/lib/logger";
import {
  DAY_FOCUS_MAX_PROJECTS,
  DISMISS_MEMORY_DAYS,
  type DayFocusResponse,
  type FocusDay,
  type FocusProject,
  type FocusRotation,
  PROPOSALS_PER_DATE,
  PROPOSALS_PER_PERSON,
} from "@/lib/needt3/day-focus";
import { prisma } from "@/lib/prisma";

import {
  DayFocusError,
  type FocusRow,
  type FocusSetInput,
  type ProposalInput,
  type ResolvedDay,
  type RotationInput,
  type RuleRow,
  addDaysToKey,
  dateRange,
  keyFromDate,
  plannedFocusMap,
  requireDateKey,
  resolveDayFocus,
} from "./rules";

/** Who is writing: the person (app, personal token, their chat AI) or an agent. */
export type FocusActor = "person" | "agent";

export const projectViewSelect = {
  id: true,
  name: true,
  color: true,
  icon: true,
  coverUrl: true,
  status: true,
} satisfies Prisma.ProjectSelect;

type ProjectRow = Prisma.ProjectGetPayload<{
  select: typeof projectViewSelect;
}>;

const toProject = (p: ProjectRow): FocusProject => ({
  id: p.id,
  name: p.name,
  color: p.color,
  icon: p.icon,
  coverUrl: p.coverUrl,
});

/** The kill switch for REST and MCP: off, nothing is read or written. */
export async function assertDayFocusOn(userId: string): Promise<void> {
  if (!(await dayFocusEnabled(userId))) {
    throw new DayFocusError("disabled", 404, "Day focus is switched off");
  }
}

/**
 * The projects this person can see in a workspace they belong to, or own
 * outright, not in Trash. Archived ones are included (callers decide).
 */
export async function visibleProjects(
  userId: string,
  ids?: string[]
): Promise<Map<string, ProjectRow>> {
  const rows = await prisma.project.findMany({
    where: {
      trashedAt: null,
      ...(ids ? { id: { in: ids } } : {}),
      OR: [{ userId }, { workspace: { members: { some: { userId } } } }],
    },
    select: projectViewSelect,
  });
  return new Map(rows.map((row) => [row.id, row]));
}

/** Every given id must be a visible, non-archived project, else not found. */
async function requireUsableProjects(
  userId: string,
  ids: string[]
): Promise<Map<string, ProjectRow>> {
  const found = await visibleProjects(userId, ids);
  for (const id of ids) {
    const project = found.get(id);
    if (!project || project.status === "archived") {
      throw new DayFocusError("not_found", 404, "Project not found");
    }
  }
  return found;
}

const dateOf = (row: { date: Date }) => keyFromDate(row.date);

function toFocusRows(
  rows: {
    id: string;
    date: Date;
    kind: string;
    projectId: string;
    position: number;
    note: string | null;
    proposedBy: string | null;
  }[]
): FocusRow[] {
  return rows.map((row) => ({
    id: row.id,
    date: dateOf(row),
    kind: row.kind,
    projectId: row.projectId,
    position: row.position,
    note: row.note,
    proposedBy: row.proposedBy,
  }));
}

/** Past proposals and week-old dismissals go; done lazily on each read. */
async function sweep(userId: string, today: string, now: Date) {
  const cutoff = new Date(
    now.getTime() - DISMISS_MEMORY_DAYS * 24 * 60 * 60 * 1000
  );
  await prisma.userDayFocus.deleteMany({
    where: {
      userId,
      OR: [
        { kind: "proposed", date: { lt: requireDateKey(today) } },
        { kind: "dismissed", updatedAt: { lt: cutoff } },
      ],
    },
  });
}

async function loadRules(userId: string): Promise<RuleRow[]> {
  return prisma.userDayFocusRule.findMany({
    where: { userId },
    select: { weekday: true, projectId: true, position: true },
    orderBy: [{ weekday: "asc" }, { position: "asc" }],
  });
}

function rotationView(
  rules: RuleRow[],
  projects: Map<string, ProjectRow>
): FocusRotation {
  const out: FocusRotation = {};
  for (const rule of [...rules].sort((a, b) => a.position - b.position)) {
    const project = projects.get(rule.projectId);
    if (!project || project.status === "archived") continue;
    (out[String(rule.weekday)] ??= []).push(toProject(project));
  }
  return out;
}

function dayView(
  day: ResolvedDay,
  projects: Map<string, ProjectRow>
): FocusDay {
  const get = (id: string) => projects.get(id);
  return {
    date: day.date,
    planned: day.planned.flatMap((p) => {
      const project = get(p.projectId);
      return project ? [{ project: toProject(project), source: p.source }] : [];
    }),
    worked: day.worked.flatMap((id) => {
      const project = get(id);
      return project ? [toProject(project)] : [];
    }),
    proposed: day.proposed.flatMap((p) => {
      const project = get(p.projectId);
      return project
        ? [{ id: p.id, project: toProject(project), note: p.note, by: p.by }]
        : [];
    }),
  };
}

/** Projects behind a set of rows and rules, split into usable and gone. */
async function projectsFor(userId: string, rows: FocusRow[], rules: RuleRow[]) {
  const ids = [
    ...new Set([
      ...rows.map((r) => r.projectId),
      ...rules.map((r) => r.projectId),
    ]),
  ];
  const found = await visibleProjects(userId, ids);
  const unavailable = new Set(
    ids.filter((id) => {
      const p = found.get(id);
      return !p || p.status === "archived";
    })
  );
  return { found, unavailable };
}

/** Local-day window of a date key, as instants. */
const dayWindow = (key: string, timeZone: string) => ({
  start: fromZonedTime(`${key}T00:00:00`, timeZone),
  end: fromZonedTime(`${addDaysToKey(key, 1)}T00:00:00`, timeZone),
});

/** Calendar events and open tasks per local date (the widget's summary line). */
async function dayCounts(userId: string, dates: string[], timeZone: string) {
  const first = dayWindow(dates[0], timeZone).start;
  const last = dayWindow(dates[dates.length - 1], timeZone).end;
  const keyOf = (date: Date) => habitDayKey(date, timeZone);
  const [events, tasks] = await Promise.all([
    prisma.calendarEvent.findMany({
      where: {
        start: { gte: first, lt: last },
        feed: { userId, enabled: true },
      },
      select: { start: true },
      take: 5000,
    }),
    prisma.task.findMany({
      where: {
        userId,
        kind: "TASK",
        isArchived: false,
        status: { not: "completed" },
        OR: [
          { scheduledStart: { gte: first, lt: last } },
          { dueDate: { gte: first, lt: last } },
        ],
      },
      select: { scheduledStart: true, dueDate: true },
      take: 5000,
    }),
  ]);
  const counts = new Map(dates.map((d) => [d, { events: 0, tasks: 0 }]));
  for (const e of events) {
    const c = counts.get(keyOf(e.start));
    if (c) c.events += 1;
  }
  for (const t of tasks) {
    const at = t.scheduledStart ?? t.dueDate;
    const c = at ? counts.get(keyOf(at)) : undefined;
    if (c) c.tasks += 1;
  }
  return counts;
}

export async function getDayFocus(
  userId: string,
  options: { from?: string; to?: string; counts?: boolean } = {},
  now: Date = newDate()
): Promise<DayFocusResponse> {
  const timeZone = await userTimeZone(userId);
  const today = habitDayKey(now, timeZone);
  const from = options.from ?? today;
  const to = options.to ?? addDaysToKey(from, 6);
  const dates = dateRange(from, to);
  await sweep(userId, today, now);

  const [rowsRaw, rules] = await Promise.all([
    prisma.userDayFocus.findMany({
      where: {
        userId,
        kind: { in: ["planned", "worked", "proposed"] },
        date: { gte: requireDateKey(from), lte: requireDateKey(to) },
      },
    }),
    loadRules(userId),
  ]);
  const rows = toFocusRows(rowsRaw);
  const { found, unavailable } = await projectsFor(userId, rows, rules);
  const resolved = resolveDayFocus({ dates, rows, rules, unavailable });
  const counts = options.counts
    ? await dayCounts(userId, dates, timeZone)
    : null;
  return {
    from,
    to,
    days: resolved.map((day) => ({
      ...dayView(day, found),
      ...(counts ? { counts: counts.get(day.date) } : {}),
    })),
    rotation: rotationView(rules, found),
  };
}

async function oneDay(userId: string, date: string): Promise<FocusDay> {
  const { days } = await getDayFocus(userId, { from: date, to: date });
  return days[0];
}

/**
 * Replace the ordered list of a date and kind (idempotent). Only the person
 * writes `planned` and `worked`; an agent gets `agent_proposes_only`.
 */
export async function setDayFocus(
  userId: string,
  input: FocusSetInput,
  actor: FocusActor = "person"
): Promise<FocusDay> {
  if (actor === "agent") {
    throw new DayFocusError(
      "agent_proposes_only",
      403,
      "Agents can only propose focus: use needt_day_focus_propose"
    );
  }
  const date = requireDateKey(input.date);
  await requireUsableProjects(userId, input.projectIds);
  await prisma.$transaction([
    prisma.userDayFocus.deleteMany({
      where: { userId, date, kind: input.kind },
    }),
    // a project that is now planned is no longer open for a proposal
    ...(input.kind === "planned" && input.projectIds.length
      ? [
          prisma.userDayFocus.deleteMany({
            where: {
              userId,
              date,
              kind: "proposed",
              projectId: { in: input.projectIds },
            },
          }),
        ]
      : []),
    prisma.userDayFocus.createMany({
      data: input.projectIds.map((projectId, position) => ({
        userId,
        date,
        kind: input.kind,
        projectId,
        position,
      })),
    }),
  ]);
  return oneDay(userId, input.date);
}

/** Partial update of the weekly rotation; an empty list clears a weekday. */
export async function setRotation(
  userId: string,
  input: RotationInput,
  actor: FocusActor = "person"
): Promise<FocusRotation> {
  if (actor === "agent") {
    throw new DayFocusError(
      "agent_proposes_only",
      403,
      "Agents can only propose focus: use needt_day_focus_propose"
    );
  }
  const all = Object.values(input.rules).flat();
  await requireUsableProjects(userId, all);
  const ops = Object.entries(input.rules).flatMap(([weekday, ids]) => [
    prisma.userDayFocusRule.deleteMany({
      where: { userId, weekday: Number(weekday) },
    }),
    prisma.userDayFocusRule.createMany({
      data: ids.map((projectId, position) => ({
        userId,
        weekday: Number(weekday),
        projectId,
        position,
      })),
    }),
  ]);
  await prisma.$transaction(ops);
  const rules = await loadRules(userId);
  const { found } = await projectsFor(userId, [], rules);
  return rotationView(rules, found);
}

export async function getRotation(userId: string): Promise<FocusRotation> {
  const rules = await loadRules(userId);
  const { found } = await projectsFor(userId, [], rules);
  return rotationView(rules, found);
}

/** An agent's suggestion for a date. Never planned, never read by the scheduler. */
export async function proposeFocus(
  userId: string,
  input: ProposalInput,
  by: string | null,
  now: Date = newDate()
) {
  const timeZone = await userTimeZone(userId);
  const today = habitDayKey(now, timeZone);
  const date = requireDateKey(input.date);
  if (input.date < today) {
    throw new DayFocusError(
      "invalid_date",
      400,
      "Proposals are for today or later"
    );
  }
  await requireUsableProjects(userId, [input.projectId]);
  await sweep(userId, today, now);

  const day = await oneDay(userId, input.date);
  if (day.planned.some((p) => p.project.id === input.projectId)) {
    throw new DayFocusError(
      "already_planned",
      409,
      "That project is already planned for the day"
    );
  }
  const existing = await prisma.userDayFocus.findUnique({
    where: {
      userId_date_kind_projectId: {
        userId,
        date,
        kind: "proposed",
        projectId: input.projectId,
      },
    },
  });
  const dismissed = await prisma.userDayFocus.findUnique({
    where: {
      userId_date_kind_projectId: {
        userId,
        date,
        kind: "dismissed",
        projectId: input.projectId,
      },
    },
  });
  if (dismissed) {
    throw new DayFocusError(
      "already_planned",
      409,
      "The person dismissed this proposal recently"
    );
  }
  const note = input.note?.trim() || null;
  if (existing) {
    const row = await prisma.userDayFocus.update({
      where: { id: existing.id },
      data: { note, proposedBy: by },
    });
    return { id: row.id, date: input.date, projectId: input.projectId, note };
  }

  // Caps: replace the oldest of the same agent, else refuse.
  const open = await prisma.userDayFocus.findMany({
    where: { userId, kind: "proposed" },
    orderBy: { createdAt: "asc" },
    select: { id: true, date: true, proposedBy: true },
  });
  const onDate = open.filter((row) => row.date.getTime() === date.getTime());
  const evict =
    onDate.length >= PROPOSALS_PER_DATE
      ? onDate.find((row) => row.proposedBy === by)
      : open.length >= PROPOSALS_PER_PERSON
        ? open.find((row) => row.proposedBy === by)
        : null;
  if (
    (onDate.length >= PROPOSALS_PER_DATE ||
      open.length >= PROPOSALS_PER_PERSON) &&
    !evict
  ) {
    throw new DayFocusError("day_full", 409, "Too many open proposals", {
      perDate: PROPOSALS_PER_DATE,
      perPerson: PROPOSALS_PER_PERSON,
    });
  }
  if (evict) await prisma.userDayFocus.delete({ where: { id: evict.id } });
  const row = await prisma.userDayFocus.create({
    data: {
      userId,
      date,
      kind: "proposed",
      projectId: input.projectId,
      note,
      proposedBy: by,
    },
  });
  return { id: row.id, date: input.date, projectId: input.projectId, note };
}

async function ownProposal(userId: string, id: string) {
  const row = await prisma.userDayFocus.findFirst({
    where: { id, userId, kind: "proposed" },
  });
  if (!row) throw new DayFocusError("not_found", 404, "Proposal not found");
  return row;
}

/** The person accepts: the project is appended to the day's planned list. */
export async function acceptProposal(
  userId: string,
  id: string,
  actor: FocusActor = "person"
): Promise<FocusDay> {
  if (actor === "agent") {
    throw new DayFocusError(
      "agent_proposes_only",
      403,
      "Only the person accepts a proposal"
    );
  }
  const row = await ownProposal(userId, id);
  const key = keyFromDate(row.date);
  await requireUsableProjects(userId, [row.projectId]);
  const day = await oneDay(userId, key);
  const ids = day.planned.map((p) => p.project.id);
  if (ids.length >= DAY_FOCUS_MAX_PROJECTS) {
    throw new DayFocusError(
      "day_full",
      409,
      `The day already has ${DAY_FOCUS_MAX_PROJECTS} planned projects`,
      { max: DAY_FOCUS_MAX_PROJECTS }
    );
  }
  const next = [...ids.filter((x) => x !== row.projectId), row.projectId];
  await prisma.$transaction([
    prisma.userDayFocus.delete({ where: { id: row.id } }),
    prisma.userDayFocus.deleteMany({
      where: { userId, date: row.date, kind: "planned" },
    }),
    prisma.userDayFocus.createMany({
      data: next.map((projectId, position) => ({
        userId,
        date: row.date,
        kind: "planned",
        projectId,
        position,
      })),
    }),
  ]);
  return oneDay(userId, key);
}

/** The person dismisses: remembered for 7 days so it is not proposed again. */
export async function dismissProposal(
  userId: string,
  id: string
): Promise<FocusDay> {
  const row = await ownProposal(userId, id);
  await prisma.userDayFocus.deleteMany({
    where: {
      userId,
      date: row.date,
      kind: "dismissed",
      projectId: row.projectId,
    },
  });
  await prisma.userDayFocus.update({
    where: { id: row.id },
    data: { kind: "dismissed" },
  });
  return oneDay(userId, keyFromDate(row.date));
}

/**
 * The planned focus of a horizon for the scheduler: date key to ordered project
 * ids (stored rows else rotation). One query for rows, one for rules. Empty
 * when the flag is off. `worked`, `proposed` and `dismissed` are never loaded.
 */
export async function loadPlannedFocus(
  userId: string,
  dates: string[]
): Promise<Map<string, string[]>> {
  if (!dates.length || !(await dayFocusEnabled(userId))) return new Map();
  const [rowsRaw, rules] = await Promise.all([
    prisma.userDayFocus.findMany({
      where: {
        userId,
        kind: "planned",
        date: {
          gte: requireDateKey(dates[0]),
          lte: requireDateKey(dates[dates.length - 1]),
        },
      },
    }),
    loadRules(userId),
  ]);
  const rows = toFocusRows(rowsRaw);
  const { unavailable } = await projectsFor(userId, rows, rules);
  return plannedFocusMap({ dates, rows, rules, unavailable });
}

/**
 * `loadPlannedFocus` for a scheduler run: local dates from today for `days`
 * days in the person's zone. Never throws: a failed read costs the soft
 * preference, not the run.
 */
export async function loadPlannedFocusHorizon(
  userId: string,
  timeZone: string,
  now: Date,
  days: number
): Promise<Map<string, string[]>> {
  try {
    const first = habitDayKey(now, timeZone);
    const dates = Array.from({ length: days + 1 }, (_, i) =>
      addDaysToKey(first, i)
    );
    return await loadPlannedFocus(userId, dates);
  } catch (error) {
    logger.warn(
      "Day focus could not be read for the scheduler",
      { error: error instanceof Error ? error.message : String(error) },
      "day-focus"
    );
    return new Map();
  }
}
