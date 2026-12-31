/* THE NOTIFICATION FEED — read-only, assembled on request from tables that
 * already exist; nothing is copied. Two groups:
 *
 *  - activity: proactive nudges, `Notification` cards, what an agent or MCP
 *    client did (AgentAction), comments and shares on pages the user can open,
 *    calendars that need reconnecting, imports that finished.
 *  - reminders: pending task reminders and tasks that are due soon or overdue.
 *
 * Each source is one indexed query limited to a 30-day window, so a request is
 * a fixed handful of queries however many items there are. Read state lives in
 * `NotificationRead` (one row per item key, plus `*` for "all up to here").
 */
import type { ConnectionBounds } from "@/services/connectors/auth";
import {
  reminderFireTime,
  reminderLabel,
  safeZone,
} from "@/services/reminders/reminder-time";
import {
  reminderInclude,
  reminderLink,
  reminderTitle,
} from "@/services/reminders/reminders";

import { localPath } from "@/lib/auth/callback-url";
import type { WorkspaceAccess } from "@/lib/auth/workspace-auth";
import { addCalendarDays, newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { openTaskWhere } from "@/lib/tasks/open-task";

const LOG_SOURCE = "notification-feed";

export const FEED_WINDOW_DAYS = 30;
export const FEED_SOURCE_CAP = 100;
export const FEED_DEFAULT_LIMIT = 30;
export const FEED_MAX_LIMIT = 100;
export const ALL_READ_KEY = "*";
const MAX_KEYS = 200;
const MAX_KEY_LENGTH = 200;

export type FeedGroup = "activity" | "reminders";

export type FeedKind =
  | "nudge"
  | "notification"
  | "agent"
  | "comment"
  | "share"
  | "sync"
  | "import"
  | "reminder"
  | "due"
  | "overdue";

/** What a row is about, so the bell can offer Done and Tomorrow. */
export interface FeedEntity {
  type: "task" | "event" | "reminder";
  id: string;
}

export interface FeedItem {
  /** Stable id of the item; pass it to the read endpoint. */
  key: string;
  group: FeedGroup;
  kind: FeedKind;
  /** The person behind it, or null when Needt itself did it. */
  actor: string | null;
  title: string;
  body: string | null;
  /** ISO time: when it happened, or for reminders when it fires or is due. */
  at: string;
  /** A same-origin path. */
  link: string;
  unread: boolean;
  /** The task or event behind the row, when there is one. */
  entity: FeedEntity | null;
  /** The reminder behind a reminder row: edit, delete and snooze use it. */
  reminderId?: string;
}

export interface FeedPage {
  items: FeedItem[];
  /** Pass as `before` to get the next page, or null at the end. */
  nextBefore: string | null;
  /** Unread activity in the window (reminders are never unread). */
  unreadCount: number;
}

type Candidate = Omit<FeedItem, "unread" | "entity"> & {
  readByOwner?: boolean;
  entity?: FeedEntity | null;
};

/** A same-origin path, or the fallback: a link from data is never trusted. */
export function safeLink(link: string | null | undefined, fallback = "/today") {
  return link && localPath(link) ? link : fallback;
}

function clip(text: string | null | undefined, max: number): string | null {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

const OP_PHRASE: Record<string, string> = {
  "task.create": "added a task",
  "task.update": "edited a task",
  "task.complete": "completed a task",
  "task.uncomplete": "reopened a task",
  "task.archive": "archived a task",
  "task.unarchive": "restored a task",
  "task.restore": "restored a task",
  "task.simplify": "simplified a task",
  "task.spread": "moved tasks to later days",
  "task.move_to_day": "moved a task to another day",
  "schedule.auto": "rescheduled your tasks",
  "schedule.restore": "put your schedule back",
  "project.create": "created a project",
  "project.archive": "archived a project",
  "project.restore": "restored a project",
  "mail.to_task": "turned a message into a task",
  "habit.log": "logged a habit",
  "habit.unlog": "cleared a habit day",
  "goal.create": "added a goal",
  "goal.update": "edited a goal",
  "goal.archive": "archived a goal",
  "goal.check_in": "checked in on a goal",
  "goal.convert_from_task": "turned a task into a goal",
};

const OP_LINK: Record<string, string> = {
  task: "/tasks",
  schedule: "/calendar",
  project: "/projects",
  mail: "/tasks",
  habit: "/habits",
  goal: "/goals",
};

export function opPhrase(op: string): string {
  return OP_PHRASE[op] ?? `ran ${op.replace(/[._]/g, " ")}`;
}

function inputTitle(input: unknown): string | null {
  if (input && typeof input === "object" && "title" in input) {
    const title = (input as { title?: unknown }).title;
    if (typeof title === "string") return clip(title, 120);
  }
  return null;
}

/** Same arithmetic as the reminder worker (services/reminders/reminder-time). */
export function reminderFiresAt(
  reminder: Parameters<typeof reminderFireTime>[0],
  timeZone = "UTC"
): Date | null {
  return reminderFireTime(reminder, timeZone);
}

interface Scope {
  userId: string;
  workspace?: WorkspaceAccess;
  /** Set when the caller is a connection made for one workspace. */
  bounds?: ConnectionBounds;
  timeZone: string;
}

/**
 * The shared workspace a connection is limited to. Rows that follow the person
 * (nudges, cards, calendar problems) are then left out, and comments and
 * shares are those of that workspace.
 */
const sharedOnly = (scope: Scope) =>
  scope.bounds && !scope.bounds.personal
    ? { workspaceId: scope.bounds.workspaceId }
    : null;

const isPersonal = (scope: Scope) =>
  scope.workspace?.dataScope.mode !== "workspace";

/** A reminder's task, when it has one, must be in the scope's workspace. */
function reminderScope(scope: Scope) {
  const taskWhere = {
    isArchived: false,
    ...workspaceOnly(scope),
  };
  return isPersonal(scope)
    ? {
        OR: [
          { taskId: null, eventId: null },
          { eventId: { not: null }, event: { archivedAt: null } },
          { task: taskWhere },
        ],
      }
    : { task: taskWhere };
}

function reminderEntity(r: {
  id: string;
  taskId: string | null;
  eventId: string | null;
}): FeedEntity {
  return r.taskId
    ? { type: "task", id: r.taskId }
    : r.eventId
      ? { type: "event", id: r.eventId }
      : { type: "reminder", id: r.id };
}

function workspaceOnly(scope: Scope) {
  return scope.workspace?.dataScope.mode === "workspace"
    ? { workspaceId: scope.workspace.dataScope.workspaceId }
    : {};
}

async function activityCandidates(
  scope: Scope,
  since: Date,
  now: Date
): Promise<Candidate[]> {
  const { userId } = scope;
  const shared = sharedOnly(scope);
  const pageAccess = {
    trashedAt: null,
    ...shared,
    OR: [{ userId }, { accessGrants: { some: { userId } } }],
  };
  const [
    nudges,
    cards,
    actions,
    comments,
    shares,
    boardComments,
    boardShares,
    feeds,
    imports,
    fired,
    overdue,
  ] = await Promise.all([
    shared
      ? []
      : prisma.proactiveNudge.findMany({
          where: { userId, createdAt: { gte: since } },
          orderBy: { createdAt: "desc" },
          take: FEED_SOURCE_CAP,
        }),
    shared
      ? []
      : prisma.notification.findMany({
          where: { userId, dismissedAt: null, createdAt: { gte: since } },
          orderBy: { createdAt: "desc" },
          take: FEED_SOURCE_CAP,
        }),
    prisma.agentAction.findMany({
      where: {
        userId,
        ...workspaceOnly(scope),
        actor: { in: ["agent", "mcp"] },
        status: "applied",
        createdAt: { gte: since },
      },
      orderBy: { createdAt: "desc" },
      take: FEED_SOURCE_CAP,
      select: {
        id: true,
        op: true,
        input: true,
        actor: true,
        createdAt: true,
      },
    }),
    prisma.pageComment.findMany({
      where: {
        userId: { not: userId },
        createdAt: { gte: since },
        page: pageAccess,
      },
      orderBy: { createdAt: "desc" },
      take: FEED_SOURCE_CAP,
      select: {
        id: true,
        body: true,
        createdAt: true,
        pageId: true,
        user: { select: { name: true } },
        page: { select: { title: true } },
      },
    }),
    prisma.pageAccessGrant.findMany({
      where: {
        userId,
        grantedById: { not: null },
        createdAt: { gte: since },
        page: { trashedAt: null, ...shared },
        NOT: { grantedById: userId },
      },
      orderBy: { createdAt: "desc" },
      take: FEED_SOURCE_CAP,
      select: {
        id: true,
        pageId: true,
        createdAt: true,
        grantedBy: { select: { name: true } },
        page: { select: { title: true } },
      },
    }),
    // Comments on a board reference, for the board's owner and for people who
    // commented on the same board before (never your own).
    prisma.moodboardItemComment.findMany({
      where: {
        authorId: { not: userId },
        createdAt: { gte: since },
        item: {
          moodboard: {
            trashedAt: null,
            archivedAt: null,
            ...shared,
            AND: [
              {
                OR: [
                  { createdById: userId },
                  { accessGrants: { some: { userId } } },
                ],
              },
              {
                OR: [
                  { createdById: userId },
                  {
                    items: {
                      some: { comments: { some: { authorId: userId } } },
                    },
                  },
                ],
              },
            ],
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: FEED_SOURCE_CAP,
      select: {
        id: true,
        moodboardId: true,
        body: true,
        createdAt: true,
        author: { select: { name: true } },
        item: { select: { moodboard: { select: { title: true } } } },
      },
    }),
    prisma.moodboardAccessGrant.findMany({
      where: {
        userId,
        grantedById: { not: null },
        createdAt: { gte: since },
        moodboard: { trashedAt: null, archivedAt: null, ...shared },
        NOT: { grantedById: userId },
      },
      orderBy: { createdAt: "desc" },
      take: FEED_SOURCE_CAP,
      select: {
        id: true,
        moodboardId: true,
        createdAt: true,
        grantedBy: { select: { name: true } },
        moodboard: { select: { title: true } },
      },
    }),
    shared
      ? []
      : prisma.calendarFeed.findMany({
          where: { userId, enabled: true, error: { not: null } },
          orderBy: { updatedAt: "desc" },
          take: FEED_SOURCE_CAP,
          select: { id: true, name: true, error: true, updatedAt: true },
        }),
    prisma.importRun.findMany({
      where: {
        userId,
        ...workspaceOnly(scope),
        status: { in: ["done", "failed"] },
        finishedAt: { gte: since },
      },
      orderBy: { finishedAt: "desc" },
      take: FEED_SOURCE_CAP,
      select: {
        id: true,
        source: true,
        status: true,
        counts: true,
        finishedAt: true,
      },
    }),
    // Reminders that have come due: the bell is where they land, whether or
    // not the worker pushed them (Settings may have kept them quiet).
    prisma.taskReminder.findMany({
      where: {
        userId,
        canceledAt: null,
        AND: [
          { OR: [{ deliveredAt: { gte: since } }, { deliveredAt: null }] },
          reminderScope(scope),
        ],
      },
      orderBy: { updatedAt: "desc" },
      take: FEED_SOURCE_CAP * 2,
      include: reminderInclude,
    }),
    prisma.task.findMany({
      where: {
        ...openTaskWhere(),
        isArchived: false,
        status: { not: "completed" },
        ...workspaceOnly(scope),
        OR: [{ userId }, { assigneeId: userId }],
        dueDate: { gte: addCalendarDays(now, -14), lt: now },
      },
      orderBy: { dueDate: "desc" },
      take: FEED_SOURCE_CAP,
      select: { id: true, title: true, dueDate: true },
    }),
  ]);

  const out: Candidate[] = [];
  for (const n of nudges) {
    out.push({
      key: `nudge:${n.id}`,
      group: "activity",
      kind: "nudge",
      actor: null,
      title: n.title,
      body: clip(n.body, 200),
      at: n.createdAt.toISOString(),
      link: safeLink(n.deepLink),
      readByOwner: n.readAt !== null,
    });
  }
  for (const n of cards) {
    out.push({
      key: `card:${n.id}`,
      group: "activity",
      kind: "notification",
      actor: null,
      title: n.title,
      body: clip(n.body, 200),
      at: n.createdAt.toISOString(),
      link: "/today",
      readByOwner: n.readAt !== null,
    });
  }
  for (const a of actions) {
    const area = a.op.split(".")[0] ?? "";
    out.push({
      key: `action:${a.id}`,
      group: "activity",
      kind: "agent",
      actor: null,
      title: `Needt ${opPhrase(a.op)}`,
      body: inputTitle(a.input),
      at: a.createdAt.toISOString(),
      link: OP_LINK[area] ?? "/today",
    });
  }
  for (const c of comments) {
    out.push({
      key: `comment:${c.id}`,
      group: "activity",
      kind: "comment",
      actor: c.user.name ?? "Someone",
      title: `${c.user.name ?? "Someone"} commented on ${c.page.title}`,
      body: clip(c.body, 200),
      at: c.createdAt.toISOString(),
      link: `/pages/${encodeURIComponent(c.pageId)}`,
    });
  }
  for (const s of shares) {
    const who = s.grantedBy?.name ?? "Someone";
    out.push({
      key: `share:${s.id}`,
      group: "activity",
      kind: "share",
      actor: who,
      title: `${who} shared ${s.page.title} with you`,
      body: null,
      at: s.createdAt.toISOString(),
      link: `/pages/${encodeURIComponent(s.pageId)}`,
    });
  }
  for (const c of boardComments) {
    const who = c.author.name ?? "Someone";
    out.push({
      key: `boardcomment:${c.id}`,
      group: "activity",
      kind: "comment",
      actor: who,
      title: `${who} commented on ${c.item.moodboard.title}`,
      body: clip(c.body, 200),
      at: c.createdAt.toISOString(),
      link: `/moodboards/${encodeURIComponent(c.moodboardId)}`,
    });
  }
  for (const s of boardShares) {
    const who = s.grantedBy?.name ?? "Someone";
    out.push({
      key: `boardshare:${s.id}`,
      group: "activity",
      kind: "share",
      actor: who,
      title: `${who} shared ${s.moodboard.title} with you`,
      body: null,
      at: s.createdAt.toISOString(),
      link: `/moodboards/${encodeURIComponent(s.moodboardId)}`,
    });
  }
  for (const f of feeds) {
    out.push({
      key: `sync:${f.id}`,
      group: "activity",
      kind: "sync",
      actor: null,
      title: `${f.name} needs reconnecting`,
      body: clip(f.error, 160),
      at: f.updatedAt.toISOString(),
      link: "/connections",
    });
  }
  for (const r of imports) {
    if (!r.finishedAt) continue;
    const counts = (r.counts ?? {}) as {
      done?: number;
      skipped?: number;
      failed?: number;
    };
    const name = r.source === "notion" ? "Notion" : "Todoist";
    const parts = [
      typeof counts.done === "number" ? `${counts.done} imported` : null,
      counts.skipped ? `${counts.skipped} skipped` : null,
      counts.failed ? `${counts.failed} failed` : null,
    ].filter(Boolean);
    out.push({
      key: `import:${r.id}`,
      group: "activity",
      kind: "import",
      actor: null,
      title:
        r.status === "failed"
          ? `${name} import failed`
          : `${name} import finished`,
      body: parts.length ? parts.join(", ") : null,
      at: r.finishedAt.toISOString(),
      link: "/connections",
    });
  }
  for (const r of fired ?? []) {
    if (r.task && r.task.status === "completed") continue;
    const fires = reminderFireTime(r, scope.timeZone);
    if (!fires || fires > now || fires < since) continue;
    out.push({
      key: `fired:${r.id}:${fires.getTime()}`,
      group: "activity",
      kind: "reminder",
      actor: null,
      title: reminderTitle(r),
      body: r.snoozedUntil
        ? "Snoozed reminder"
        : reminderLabel({ ...r, onEvent: !!r.eventId }, scope.timeZone),
      at: fires.toISOString(),
      link: reminderLink(r),
      entity: reminderEntity(r),
      reminderId: r.id,
    });
  }
  for (const t of overdue ?? []) {
    if (!t.dueDate) continue;
    out.push({
      key: `overdue:${t.id}:${t.dueDate.getTime()}`,
      group: "activity",
      kind: "overdue",
      actor: null,
      title: t.title,
      body: "Overdue",
      at: t.dueDate.toISOString(),
      link: `/today?task=${encodeURIComponent(t.id)}`,
      entity: { type: "task", id: t.id },
    });
  }
  return out;
}

async function reminderCandidates(
  scope: Scope,
  now: Date
): Promise<Candidate[]> {
  const { userId } = scope;
  const horizon = addCalendarDays(now, 30);
  const taskScope = {
    isArchived: false,
    status: { not: "completed" },
    ...workspaceOnly(scope),
  };
  const mine = { OR: [{ userId }, { assigneeId: userId }] };
  const [reminders, due] = await Promise.all([
    prisma.taskReminder.findMany({
      where: {
        userId,
        canceledAt: null,
        deliveredAt: null,
        deliveryStatus: { in: ["PENDING", "FAILED"] },
        ...reminderScope(scope),
      },
      take: FEED_SOURCE_CAP * 2,
      include: reminderInclude,
    }),
    prisma.task.findMany({
      where: {
        ...taskScope,
        ...mine,
        ...openTaskWhere(),
        dueDate: { gte: now, lte: addCalendarDays(now, 2) },
      },
      orderBy: { dueDate: "asc" },
      take: FEED_SOURCE_CAP,
      select: { id: true, title: true, dueDate: true },
    }),
  ]);

  const out: Candidate[] = [];
  const withReminder = new Set<string>();
  for (const r of reminders) {
    if (r.task && r.task.status === "completed") continue;
    const fires = reminderFireTime(r, scope.timeZone);
    if (!fires || fires <= now || fires > horizon) continue;
    if (r.taskId) withReminder.add(r.taskId);
    out.push({
      key: `reminder:${r.id}`,
      group: "reminders",
      kind: "reminder",
      actor: null,
      title: reminderTitle(r),
      body: reminderLabel({ ...r, onEvent: !!r.eventId }, scope.timeZone),
      at: fires.toISOString(),
      link: reminderLink(r),
      entity: reminderEntity(r),
      reminderId: r.id,
    });
  }
  for (const t of due) {
    if (!t.dueDate || t.dueDate < now || withReminder.has(t.id)) continue;
    out.push({
      key: `due:${t.id}`,
      group: "reminders",
      kind: "due",
      actor: null,
      title: t.title,
      body: "Due soon",
      at: t.dueDate.toISOString(),
      link: `/today?task=${encodeURIComponent(t.id)}`,
      entity: { type: "task", id: t.id },
    });
  }
  return out;
}

/**
 * One page of the feed. Activity is newest first and pages by `before` (an ISO
 * time); reminders are soonest first and come in one page.
 */
export async function getNotificationFeed(input: {
  userId: string;
  workspace?: WorkspaceAccess;
  bounds?: ConnectionBounds;
  group: FeedGroup;
  limit?: number;
  before?: string | null;
  now?: Date;
}): Promise<FeedPage> {
  const now = input.now ?? newDate();
  const limit = Math.min(
    Math.max(input.limit ?? FEED_DEFAULT_LIMIT, 1),
    FEED_MAX_LIMIT
  );
  const settings = await prisma.userSettings.findUnique({
    where: { userId: input.userId },
    select: { timeZone: true },
  });
  const scope: Scope = {
    userId: input.userId,
    workspace: input.workspace,
    bounds: input.bounds,
    timeZone: safeZone(settings?.timeZone),
  };
  const since = addCalendarDays(now, -FEED_WINDOW_DAYS);

  const [activity, reminders] = await Promise.all([
    activityCandidates(scope, since, now),
    input.group === "reminders"
      ? reminderCandidates(scope, now)
      : Promise.resolve([]),
  ]);

  const keys = activity.map((c) => c.key);
  const reads = keys.length
    ? await prisma.notificationRead.findMany({
        where: { userId: input.userId, key: { in: [...keys, ALL_READ_KEY] } },
        select: { key: true, readAt: true, snoozedUntil: true },
      })
    : [];
  const readAt = new Map<string, Date>();
  const snoozed = new Map<string, Date>();
  for (const r of reads) {
    readAt.set(r.key, r.readAt);
    if (r.snoozedUntil) snoozed.set(r.key, r.snoozedUntil);
  }
  const allReadAt = readAt.get(ALL_READ_KEY) ?? null;

  const withState = activity
    // "Tomorrow" hides a row until then; it comes back unread.
    .filter((item) => {
      const until = snoozed.get(item.key);
      return !until || until <= now;
    })
    .map<FeedItem>(({ readByOwner, entity, ...item }) => {
      const until = snoozed.get(item.key);
      const read = readAt.get(item.key);
      return {
        ...item,
        entity: entity ?? null,
        unread: until
          ? !(read && read > until)
          : !readByOwner &&
            !read &&
            !(allReadAt && newDate(item.at) <= allReadAt),
      };
    })
    .sort((a, b) =>
      a.at < b.at ? 1 : a.at > b.at ? -1 : a.key < b.key ? -1 : 1
    );
  const unreadCount = withState.filter((i) => i.unread).length;

  if (input.group === "reminders") {
    const items = reminders
      // Reminder rows carry no read state; readByOwner is never set on them.
      .map<FeedItem>(({ entity, ...r }) => ({
        ...r,
        entity: entity ?? null,
        unread: false,
      }))
      .sort((a, b) => (a.at < b.at ? -1 : 1))
      .slice(0, limit);
    return { items, nextBefore: null, unreadCount };
  }

  const before = input.before ? newDate(input.before) : null;
  const usable =
    before && !Number.isNaN(before.getTime())
      ? withState.filter((i) => newDate(i.at) < before)
      : withState;
  const items = usable.slice(0, limit);
  const nextBefore =
    usable.length > limit ? (items[items.length - 1]?.at ?? null) : null;
  return { items, nextBefore, unreadCount };
}

export class NotificationReadError extends Error {}

/** Marks the given item keys read, or everything up to now with `all`. */
export async function markNotificationsRead(input: {
  userId: string;
  all?: boolean;
  keys?: unknown;
  now?: Date;
}): Promise<{ marked: number }> {
  const now = input.now ?? newDate();
  if (input.all === true) {
    await prisma.notificationRead.upsert({
      where: { userId_key: { userId: input.userId, key: ALL_READ_KEY } },
      create: { userId: input.userId, key: ALL_READ_KEY, readAt: now },
      update: { readAt: now },
    });
    return { marked: -1 };
  }
  if (
    !Array.isArray(input.keys) ||
    input.keys.length === 0 ||
    input.keys.length > MAX_KEYS ||
    !input.keys.every(
      (k) =>
        typeof k === "string" &&
        k.length > 0 &&
        k.length <= MAX_KEY_LENGTH &&
        k !== ALL_READ_KEY
    )
  ) {
    throw new NotificationReadError(
      `Send { "all": true } or { "keys": [1 to ${MAX_KEYS} item keys] }.`
    );
  }
  const keys = [...new Set(input.keys as string[])];
  const result = await prisma.notificationRead.createMany({
    data: keys.map((key) => ({ userId: input.userId, key, readAt: now })),
    skipDuplicates: true,
  });
  // A row that came back from a snooze is read again by a fresh mark.
  await prisma.notificationRead.updateMany({
    where: {
      userId: input.userId,
      key: { in: keys },
      snoozedUntil: { not: null, lte: now },
    },
    data: { readAt: now, snoozedUntil: null },
  });
  logger.debug(
    "Notifications marked read",
    { count: result.count },
    LOG_SOURCE
  );
  return { marked: result.count };
}

/** "Tomorrow" on rows that are not reminders: hidden until `until`. */
export async function snoozeNotifications(input: {
  userId: string;
  keys: unknown;
  until: Date;
  now?: Date;
}): Promise<{ snoozed: number }> {
  const now = input.now ?? newDate();
  if (
    !Array.isArray(input.keys) ||
    input.keys.length === 0 ||
    input.keys.length > MAX_KEYS ||
    !input.keys.every(
      (k) =>
        typeof k === "string" &&
        k.length > 0 &&
        k.length <= MAX_KEY_LENGTH &&
        k !== ALL_READ_KEY
    )
  ) {
    throw new NotificationReadError(
      `Send { "keys": [1 to ${MAX_KEYS} item keys], "until": ISO time }.`
    );
  }
  if (Number.isNaN(input.until.getTime()) || input.until <= now) {
    throw new NotificationReadError("until must be a future ISO time.");
  }
  const keys = [...new Set(input.keys as string[])];
  await prisma.$transaction(
    keys.map((key) =>
      prisma.notificationRead.upsert({
        where: { userId_key: { userId: input.userId, key } },
        create: {
          userId: input.userId,
          key,
          readAt: now,
          snoozedUntil: input.until,
        },
        update: { readAt: now, snoozedUntil: input.until },
      })
    )
  );
  return { snoozed: keys.length };
}
