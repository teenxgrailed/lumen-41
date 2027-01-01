import { NextRequest } from "next/server";

import { POST as undoPost } from "@/app/api/agent/actions/[id]/undo/route";
import { GET as blockingActiveGet } from "@/app/api/blocking/active/route";
import {
  DELETE as blockingProfileDelete,
  PATCH as blockingProfilePatch,
} from "@/app/api/blocking/profiles/[id]/route";
import {
  GET as blockingProfilesGet,
  POST as blockingProfilesPost,
} from "@/app/api/blocking/profiles/route";
import { POST as controlPost } from "@/app/api/connect/control/route";
import { POST as opsPost } from "@/app/api/connect/ops/[name]/route";
import {
  DELETE as reminderDelete,
  PATCH as reminderPatch,
} from "@/app/api/connect/reminders/[id]/route";
import {
  GET as remindersGet,
  POST as remindersPost,
} from "@/app/api/connect/reminders/route";
import { POST as reschedulePreviewPost } from "@/app/api/connect/reschedule-preview/route";
import { POST as reschedulePost } from "@/app/api/connect/reschedule/route";
import {
  GET as scheduleGet,
  POST as schedulePost,
} from "@/app/api/connect/schedule/route";
import { POST as createTaskPost } from "@/app/api/connect/tasks/route";
import {
  AssistantMemoryError,
  assistantMemoryResult,
  clearAgentMemories,
  forgetForUser,
  isLearningEnabled,
  listAgentMemories,
  publicMemory,
  rememberFromAssistant,
  updateMemoryForUser,
} from "@/services/ai/memory";
import { blockingProfileFields } from "@/services/blocking/profile";
import { authorizeConnectorWorkspace } from "@/services/connectors/auth";
import type { BearerAuth } from "@/services/connectors/bearer";
import { calendarSelect } from "@/services/connectors/calendar-fields";
import { CONNECTOR_CONTROL_ACTIONS } from "@/services/connectors/control-actions";
import { createLocalEvent } from "@/services/connectors/local-events";
import {
  INTERNAL_TASK_KEYS,
  compact,
  compactPage,
  compactRow,
} from "@/services/connectors/mcp/compact";
import {
  DayFocusError,
  assertDayFocusOn,
  focusSetSchema,
  getDayFocus,
  proposalSchema,
  proposeFocus,
  rotationSchema,
  setDayFocus,
  setRotation,
} from "@/services/day-focus";
import {
  DayPlanError,
  buildDraft,
  cleanupSomeday,
  closeDay,
  closeDaySchema,
  dayPlanUpdateSchema,
  getDayPlan,
  getPlanSettings,
  listSomeday,
  planSettingsPatchSchema,
  restoreSomeday,
  sendToSomeday,
  suggestLimit,
  updateDayPlan,
  updatePlanSettings,
} from "@/services/day-plan";
import { userTimeZone } from "@/services/day-plan/settings";
import { type GoalRow, loadGoalViews } from "@/services/goals/progress";
import {
  HabitCompletionDateError,
  setHabitCompletionToday,
} from "@/services/habits/habit-service";
import {
  QuitHabitEventError,
  getQuitSummary,
  quitGate,
  quitReadGate,
  recordHabitEvent,
} from "@/services/habits/quit-service";
import {
  getMoodboard,
  listMoodboards,
} from "@/services/moodboards/moodboard-service";
import { OpError, runOp } from "@/services/ops";
import { BATCH_MAX_ITEMS, DELETE_ITEM_TYPES } from "@/services/ops/ops/batch";
import {
  AI_PAGE_NOT_EDITABLE,
  AI_PAGE_UNAVAILABLE,
} from "@/services/pages/ai-page-access";
import {
  appendPageBlocks,
  createPage,
  duplicatePage,
  getPage,
  listPages,
  updatePage,
} from "@/services/pages/page-service";
import {
  PAGE_TEXT_MAX_LENGTH,
  pageBlocksFromText,
} from "@/services/pages/page-text-blocks";
import {
  PageCollaborationActiveError,
  PageRevisionConflictError,
  writePageBlocks,
} from "@/services/pages/page-write-path";
import { LiveTableUncertainError } from "@/services/pages/table-live";
import {
  appendPageTableRows,
  createPageTable,
  getPageTable,
  listPageTables,
  updatePageTableRow,
} from "@/services/pages/table-service";
import {
  personalBlockSelect,
  personalBlockView,
} from "@/services/personal-time/service";
import { getProjectAiPrompt } from "@/services/projects/ai-prompt";
import { CoverError, downloadCover } from "@/services/projects/cover";
import {
  RoadmapError,
  type RoadmapSetInput,
  getRoadmap,
  setRoadmap,
} from "@/services/roadmap/service";
import {
  SEARCHABLE_TYPES,
  searchWorkspace,
} from "@/services/search/workspace-search";
import {
  SUBTASK_GUIDANCE,
  appendSubtasks,
  entrySchema,
  normalizeSubtasks,
  setSubtaskDone,
  subtaskListSchema,
  subtaskSelect,
} from "@/services/tasks/subtasks";
import { placementFields } from "@/services/tasks/task-placement";
import {
  type TaskFieldPatch,
  updateTaskFields,
} from "@/services/tasks/task-update";
import {
  energy,
  labelIds,
  priorityOrNone,
  repeatRule,
  taskFieldPatchFrom,
  taskIconField,
  taskUpdateFields,
} from "@/services/tasks/task-update-input";
import {
  HabitKind,
  PageAuthor,
  type Prisma,
  WorkspaceKind,
  WorkspaceRole,
} from "@prisma/client";
import { z } from "zod";

import {
  WORKSPACE_HEADER,
  type WorkspaceAccess,
  workspaceDataScopeWhere,
} from "@/lib/auth/workspace-auth";
import { newDate } from "@/lib/date-utils";
import { effectiveSubscriptionPlan } from "@/lib/entitlements";
import { projectRoadmapEnabled } from "@/lib/feature-flags";
import {
  GOAL_AREAS,
  GOAL_NOTE_MAX,
  GOAL_PROJECTS_MAX,
  GOAL_TITLE_MAX,
  GOAL_UNIT_MAX,
} from "@/lib/goals";
import { habitDayKey } from "@/lib/habit-completion-date";
import { listMailMessages } from "@/lib/mail-db";
import { ADMIN_READ_SCOPE, type McpScope } from "@/lib/mcp-config";
import {
  DAY_FOCUS_MAX_PROJECTS,
  DAY_FOCUS_MAX_RANGE_DAYS,
} from "@/lib/needt3/day-focus";
import { DOC_ORIGIN, withOriginPageId } from "@/lib/needt3/origin-page";
import { ROADMAP_SOURCES } from "@/lib/needt3/roadmap-stages";
import { PAGE_LIST_SORTS, type PageListSort } from "@/lib/pages/list-sort";
import {
  TABLE_COLUMN_TYPES,
  TABLE_MAX_OPTIONS,
} from "@/lib/pages/table-columns";
import {
  TABLE_MAX_CELL_LENGTH,
  TABLE_MAX_COLUMNS,
  TABLE_MAX_NAME_LENGTH,
  TABLE_MAX_ROWS_PER_WRITE,
  TableConflictError,
  TableInputError,
  TableNotFoundError,
} from "@/lib/pages/table-data";
import { PLAN_LIMITS } from "@/lib/plan-limits";
import { prisma } from "@/lib/prisma";
import type { RealtimeEventType } from "@/lib/realtime/channels";
import { publishRealtimeEventSafe } from "@/lib/realtime/publish";
import { kindWhere } from "@/lib/tasks/open-task";

import { TaskStatus } from "@/types/task";

import { ADMIN_DRAFT_TOOLS, ADMIN_TOOLS, isAdminTool } from "./admin-tools";
import { answerText } from "./answer-size";
import { HUB_TOOLS, isHubTool } from "./hub-tools";
import { type JsonSchema, zodToJsonSchema } from "./json-schema";

/** Hard ceiling on rows returned by one list or search call. */
export const MCP_LIST_LIMIT_MAX = 50;

export interface McpToolContext {
  /** The incoming MCP request; carries the caller's bearer token and workspace. */
  request: NextRequest;
  userId: string;
  /** Who the bearer token speaks for: its kind, scopes and bound workspace. */
  auth: BearerAuth;
  /**
   * The `workspaceId` tool argument: OAuth clients (claude.ai, ChatGPT)
   * cannot send the X-Workspace-Id header, so every tool takes it.
   */
  workspaceId?: string;
  /** This address shows no QUIT habits (see `McpSurface`). */
  withoutQuitHabits?: boolean;
}

/** Which habits this connection is shown. */
function habitsShown(ctx: McpToolContext): Prisma.HabitWhereInput {
  return ctx.withoutQuitHabits ? { kind: HabitKind.BUILD } : {};
}

export interface McpToolResult {
  content: { type: "text"; text: string }[];
  isError?: boolean;
}

export interface McpToolAnnotations {
  /** Human name shown in connector directories and tool pickers. */
  title: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  /** Needt only touches the person's own workspace, never the open web. */
  openWorldHint: boolean;
}

export interface McpTool<S extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  description: string;
  input: S;
  /** Every tool says whether it reads or writes, and whether it can destroy. */
  annotations: McpToolAnnotations & {
    readOnlyHint: boolean;
    destructiveHint: boolean;
  };
  /** Scopes the call needs; defaults to read for read-only tools, else write. */
  scopes?(args: z.infer<S>): McpScope[];
  invoke(ctx: McpToolContext, args: z.infer<S>): Promise<McpToolResult>;
}

/**
 * Tells the open app what a successful write changed, so every connected
 * client refreshes without a reload. The UI's own writes update their cache
 * directly; a write that arrives over MCP has no such path.
 */
type Publishes<S extends z.ZodTypeAny> =
  | readonly RealtimeEventType[]
  | ((args: z.infer<S>) => readonly RealtimeEventType[]);

function defineTool<S extends z.ZodTypeAny>(
  tool: McpTool<S>,
  publishes?: Publishes<S>
): McpTool {
  if (!publishes) return tool as unknown as McpTool;
  const invoke = tool.invoke;
  return {
    ...tool,
    async invoke(ctx: McpToolContext, args: z.infer<S>) {
      const result = await invoke(ctx, args);
      if (!result.isError) {
        const types =
          typeof publishes === "function" ? publishes(args) : publishes;
        for (const type of types) {
          await publishRealtimeEventSafe(ctx.userId, type);
        }
      }
      return result;
    },
  } as unknown as McpTool;
}

export function toolResult(payload: unknown): McpToolResult {
  // No indent: whitespace is ~17% of a pretty-printed answer, all of it tokens.
  return {
    content: [{ type: "text", text: answerText(payload) }],
  };
}

export function toolError(payload: unknown): McpToolResult {
  return { ...toolResult(payload), isError: true };
}

type RouteHandler<P extends Record<string, string>> = (
  request: NextRequest,
  context: { params: Promise<P> }
) => Promise<Response | undefined>;

/**
 * Runs an existing connector route in-process with the caller's own
 * Authorization and workspace headers, so authentication, workspace scoping
 * and confirmation rules stay defined once, in the route.
 */
async function callRoute<P extends Record<string, string>>(
  ctx: McpToolContext,
  handler: RouteHandler<P>,
  path: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  body?: unknown,
  params: P = {} as P,
  /** What the tool shows of a good answer; the route itself stays raw. */
  shape: (payload: unknown) => unknown = (payload) => payload
): Promise<McpToolResult> {
  const headers = new Headers({ "content-type": "application/json" });
  const authorization = ctx.request.headers.get("authorization");
  if (authorization) headers.set("authorization", authorization);
  const workspaceHeader = ctx.request.headers.get(WORKSPACE_HEADER);
  if (workspaceHeader) headers.set(WORKSPACE_HEADER, workspaceHeader);

  const url = new URL(path, ctx.request.url);
  const workspaceQuery =
    ctx.workspaceId ?? ctx.request.nextUrl.searchParams.get("workspaceId");
  if (workspaceQuery) url.searchParams.set("workspaceId", workspaceQuery);

  const response = await handler(
    new NextRequest(url, {
      method,
      headers,
      body:
        method === "GET" || method === "DELETE"
          ? undefined
          : JSON.stringify(body ?? {}),
    }),
    { params: Promise.resolve(params) }
  );
  if (!response) return toolError({ status: 500, error: "No response" });
  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { text };
  }
  return response.ok
    ? toolResult(shape(payload))
    : toolError({ status: response.status, error: payload });
}

/** A page from one block on; `blocksFrom` says where the shown part starts. */
function blocksFrom(page: unknown, from: number): unknown {
  const { blocks, ...rest } = page as { blocks?: unknown };
  return Array.isArray(blocks)
    ? { ...rest, blocksFrom: from, blocks: blocks.slice(from) }
    : page;
}

/** The tasks, projects, calendars and events of an answer, as needt_list shows them. */
function compactLists(payload: unknown): unknown {
  if (!payload || typeof payload !== "object") return payload;
  return Object.fromEntries(
    Object.entries(payload).map(([key, value]) => [
      key,
      Array.isArray(value)
        ? value.map((row) =>
            compactRow(row, key === "tasks" ? INTERNAL_TASK_KEYS : undefined)
          )
        : value,
    ])
  );
}

async function workspaceAccess(
  ctx: McpToolContext,
  role: WorkspaceRole
): Promise<{ workspace: WorkspaceAccess } | { error: McpToolResult }> {
  const auth = await authorizeConnectorWorkspace(
    ctx.request,
    ctx.userId,
    role,
    {
      workspaceId: ctx.workspaceId,
      boundWorkspaceId: ctx.auth.workspaceId,
    }
  );
  if ("response" in auth && auth.response) {
    return {
      error: toolError({
        status: auth.response.status,
        error: await auth.response.json().catch(() => null),
      }),
    };
  }
  return { workspace: auth.workspace as WorkspaceAccess };
}

const readAccess = (ctx: McpToolContext) =>
  workspaceAccess(ctx, WorkspaceRole.VIEWER);

/** Writes need an editor seat in the workspace the call resolves to. */
const writeAccess = (ctx: McpToolContext) =>
  workspaceAccess(ctx, WorkspaceRole.EDITOR);

/** A task's subtasks, in the order they are done. */
const taskPartsInclude = {
  parts: { orderBy: { position: "asc" as const }, select: subtaskSelect },
  // Labels, and files without their bytes (read the bytes in the app or at
  // /api/tasks/:id/attachments/:attachmentId).
  tags: { select: { id: true, name: true, color: true } },
  attachments: {
    where: { bytes: { not: null } },
    orderBy: { createdAt: "asc" as const },
    select: { id: true, name: true, mimeType: true, size: true },
  },
};

// TODO: the needt_view_* tools (saved views) return raw rows too; give them the
// same compact pass and a `verbose` flag when they land.

/** `verbose` on needt_get, needt_list and needt_search: the full row, nulls included. */
const VERBOSE_FIELD = z
  .boolean()
  .optional()
  .describe(
    "Return every column, including null, empty and internal ones. Off by default: a field that is missing from the answer is null or empty."
  );

/** Internal columns the compact answer leaves out, by object type. */
const dropKeysFor = (type: string) =>
  type === "task" ? INTERNAL_TASK_KEYS : undefined;

const LIST_TYPES = [
  "task",
  "project",
  "event",
  "calendar",
  "page",
  "habit",
  "mail",
  "moodboard",
  "personal_time",
  "goal",
] as const;
type ListType = (typeof LIST_TYPES)[number];

const mailSelect = {
  id: true,
  threadId: true,
  fromName: true,
  fromAddress: true,
  toAddresses: true,
  subject: true,
  snippet: true,
  date: true,
  isRead: true,
  isArchived: true,
  snoozedUntil: true,
  labels: true,
  account: { select: { id: true, provider: true, address: true } },
} as const;

function page<T extends { id: string }>(rows: T[], limit: number) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return {
    items,
    nextCursor: hasMore ? (items[items.length - 1]?.id ?? null) : null,
  };
}

function cursorArgs(cursor: string | undefined): {
  cursor?: { id: string };
  skip?: number;
} {
  return cursor ? { cursor: { id: cursor }, skip: 1 } : {};
}

/** Cursor paging over a list a service returns whole. */
function sliceAfter<T extends { id: string }>(
  rows: T[],
  args: { limit: number; cursor?: string }
) {
  const start = args.cursor
    ? rows.findIndex((row) => row.id === args.cursor) + 1
    : 0;
  return page(rows.slice(start, start + args.limit + 1), args.limit);
}

/**
 * Calendars, personal time and mail belong to the person, not to a workspace.
 * A token or grant limited to a Team workspace must not reach them, so they
 * answer only from the personal workspace, as calendar events already do.
 */
function personalOnlyList(what: string) {
  return {
    items: [],
    nextCursor: null,
    note: `${what} are personal; switch to the personal workspace to read them.`,
  };
}

/**
 * MCP callers read and write pages as AI actors: pages in a private tree are
 * never listed, read, searched, appended to or used as a parent.
 */
function mcpPageActor(ctx: McpToolContext, workspace: WorkspaceAccess) {
  return { userId: ctx.userId, workspace, ai: true };
}

async function listRows(
  type: ListType,
  ctx: McpToolContext,
  workspace: WorkspaceAccess,
  args: {
    limit: number;
    cursor?: string;
    includeArchived?: boolean;
    from?: string;
    to?: string;
    originPageId?: string;
    kind?: "task" | "idea" | "any";
    sort?: PageListSort;
    dir?: "asc" | "desc";
  }
) {
  const { userId } = ctx;
  const scope = workspaceDataScopeWhere(workspace, userId);
  const take = args.limit + 1;
  const personal = workspace.workspaceKind === WorkspaceKind.PERSONAL;
  const order = [{ createdAt: "desc" as const }, { id: "desc" as const }];

  switch (type) {
    case "task":
      return page(
        (
          await prisma.task.findMany({
            where: {
              ...scope,
              // Tasks unless asked: an idea (idea cards) is never a surprise.
              ...kindWhere(args.kind, userId),
              ...(args.includeArchived
                ? {}
                : { isArchived: false, trashedAt: null }),
              ...(args.originPageId
                ? { originKind: DOC_ORIGIN, originId: args.originPageId }
                : {}),
            },
            include: taskPartsInclude,
            orderBy: order,
            take,
            ...cursorArgs(args.cursor),
          })
        ).map(withOriginPageId),
        args.limit
      );
    case "project":
      return page(
        await prisma.project.findMany({
          where: {
            ...scope,
            ...(args.includeArchived ? {} : { status: { not: "archived" } }),
          },
          orderBy: order,
          take,
          ...cursorArgs(args.cursor),
        }),
        args.limit
      );
    case "event":
      if (!personal) {
        return {
          items: [],
          nextCursor: null,
          note: "Calendar events are personal; switch to the personal workspace to read them.",
        };
      }
      return page(
        await prisma.calendarEvent.findMany({
          where: {
            feed: { userId, enabled: true },
            ...(args.includeArchived ? {} : { archivedAt: null }),
            ...(args.from ? { end: { gte: newDate(args.from) } } : {}),
            ...(args.to ? { start: { lte: newDate(args.to) } } : {}),
          },
          orderBy: [{ start: "asc" }, { id: "asc" }],
          take,
          ...cursorArgs(args.cursor),
        }),
        args.limit
      );
    case "calendar":
      if (!personal) return personalOnlyList("Calendars");
      return page(
        await prisma.calendarFeed.findMany({
          where: {
            userId,
            ...(args.includeArchived ? {} : { enabled: true }),
          },
          select: calendarSelect,
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take,
          ...cursorArgs(args.cursor),
        }),
        args.limit
      );
    case "page":
      return sliceAfter(
        await listPages(mcpPageActor(ctx, workspace), {
          sort: args.sort,
          dir: args.dir,
        }),
        args
      );
    case "moodboard":
      // Slim rows: the app's list also carries member emails and previews.
      return sliceAfter(
        (await listMoodboards({ userId, workspace })).map((board) => ({
          id: board.id,
          title: board.title,
          accessRole: board.accessRole,
          itemCount: board.itemCount,
          createdAt: board.createdAt,
          updatedAt: board.updatedAt,
        })),
        args
      );
    case "personal_time":
      if (!personal) return personalOnlyList("Personal time blocks");
      return page(
        (
          await prisma.personalBlock.findMany({
            where: {
              userId,
              ...(args.includeArchived ? {} : { archivedAt: null }),
            },
            select: personalBlockSelect,
            orderBy: [{ start: "asc" }, { id: "asc" }],
            take,
            ...cursorArgs(args.cursor),
          })
        ).map(personalBlockView),
        args.limit
      );
    case "goal": {
      const rows = page(
        (await prisma.goal.findMany({
          where: {
            ...scope,
            ...(args.includeArchived ? {} : { archivedAt: null }),
          },
          orderBy: order,
          take,
          ...cursorArgs(args.cursor),
        })) as GoalRow[],
        args.limit
      );
      return {
        ...rows,
        items: await loadGoalViews(prisma, scope, rows.items),
      };
    }
    case "habit":
      return page(
        await prisma.habit.findMany({
          where: {
            ...scope,
            userId,
            ...habitsShown(ctx),
            ...(args.includeArchived ? {} : { archivedAt: null }),
          },
          orderBy: order,
          take,
          ...cursorArgs(args.cursor),
        }),
        args.limit
      );
    case "mail": {
      if (!personal) return personalOnlyList("Mail messages");
      const rows = await listMailMessages({
        userId,
        take: args.limit,
        cursor: args.cursor ?? null,
      });
      return page(
        rows.map((row) => ({
          id: row.id,
          threadId: row.threadId,
          fromName: row.fromName,
          fromAddress: row.fromAddress,
          subject: row.subject,
          snippet: row.snippet,
          date: row.date,
          isRead: row.isRead,
          labels: row.labels,
          account: row.account,
        })),
        args.limit
      );
    }
  }
}

async function getRow(
  type: ListType,
  id: string,
  ctx: McpToolContext,
  workspace: WorkspaceAccess
): Promise<unknown> {
  const { userId } = ctx;
  const scope = workspaceDataScopeWhere(workspace, userId);
  switch (type) {
    case "task": {
      const task = await prisma.task.findFirst({
        // another member's idea is not found (ideas are personal)
        where: { id, ...scope, ...kindWhere("any", userId) },
        include: {
          scheduledBlocks: { orderBy: { chunkIndex: "asc" } },
          ...taskPartsInclude,
        },
      });
      return task && withOriginPageId(task);
    }
    case "project":
      return prisma.project.findFirst({ where: { id, ...scope } });
    case "event":
      if (workspace.workspaceKind !== WorkspaceKind.PERSONAL) return null;
      return prisma.calendarEvent.findFirst({
        where: { id, feed: { userId } },
      });
    case "calendar":
      if (workspace.workspaceKind !== WorkspaceKind.PERSONAL) return null;
      return prisma.calendarFeed.findFirst({
        where: { id, userId },
        select: calendarSelect,
      });
    case "page":
      return getPage(mcpPageActor(ctx, workspace), id);
    case "habit":
      return prisma.habit.findFirst({
        where: { id, ...scope, userId, ...habitsShown(ctx) },
      });
    case "goal":
      try {
        const read = await runOp(
          "goal.get",
          { goalId: id },
          { userId, workspace, actor: "mcp" }
        );
        return read.result;
      } catch (error) {
        if (error instanceof OpError && error.code === "NOT_FOUND") return null;
        throw error;
      }
    case "mail":
      if (workspace.workspaceKind !== WorkspaceKind.PERSONAL) return null;
      return prisma.mailMessage.findFirst({
        where: { id, account: { userId } },
        // Metadata only: mail.read never includes message bodies.
        select: mailSelect,
      });
    case "moodboard":
      return getMoodboard({ userId, workspace }, id);
    case "personal_time": {
      if (workspace.workspaceKind !== WorkspaceKind.PERSONAL) return null;
      const block = await prisma.personalBlock.findFirst({
        where: { id, userId },
        select: personalBlockSelect,
      });
      return block && personalBlockView(block);
    }
  }
}

/** NONE is "No priority". */
/** Tools of QUIT habits: listed and callable only with `habits_quit` on. */
const QUIT_TOOL_NAMES: ReadonlySet<string> = new Set([
  "needt_habit_event",
  "needt_habit_quit_summary",
]);

export const isQuitTool = (tool: { name: string }): boolean =>
  QUIT_TOOL_NAMES.has(tool.name);

/** The focus blocking tools; both answer 404 while `focus_blocking` is off. */
export const isBlockingTool = (tool: { name: string }): boolean =>
  tool.name === "needt_blocking" || tool.name === "needt_blocking_profile";

/** A refused quit gate as a tool error: 403 names the upgrade, 404 the flag. */
function quitGateError(
  gate: NonNullable<Awaited<ReturnType<typeof quitGate>>>
) {
  return gate.status === 403
    ? {
        status: 403,
        error: "UPGRADE_REQUIRED",
        message: "Quit habits are part of Pro.",
        plan: gate.plan,
      }
    : { status: 404, error: "Not found" };
}

/**
 * The day plan and Someday tools: listed and callable only while `day_plan` is
 * on for the account (the kill switch hides all of them).
 */
const DAY_PLAN_TOOL_NAMES: ReadonlySet<string> = new Set([
  "needt_day_plan",
  "needt_day_plan_edit",
  "needt_day_plan_draft",
  "needt_day_plan_close",
  "needt_day_plan_settings",
  "needt_someday",
  "needt_someday_move",
  "needt_someday_restore",
  "needt_someday_cleanup",
]);

export const isDayPlanTool = (tool: { name: string }): boolean =>
  DAY_PLAN_TOOL_NAMES.has(tool.name);

/** The three day focus tools exist only while `day_focus` is on. */
const DAY_FOCUS_TOOL_NAMES: ReadonlySet<string> = new Set([
  "needt_day_focus_get",
  "needt_day_focus_set",
  "needt_day_focus_propose",
]);

export const isDayFocusTool = (tool: { name: string }): boolean =>
  DAY_FOCUS_TOOL_NAMES.has(tool.name);

/**
 * Day focus belongs to the person like the day plan: a shared workspace is
 * refused, and the flag must be on (also checked when the tool list is built).
 */
async function dayFocusGate(
  ctx: McpToolContext,
  mode: "read" | "write"
): Promise<McpToolResult | null> {
  const access =
    mode === "read" ? await readAccess(ctx) : await writeAccess(ctx);
  if ("error" in access) return access.error;
  if (access.workspace.workspaceKind !== WorkspaceKind.PERSONAL) {
    return toolError({
      status: 400,
      error: "Day focus belongs to the personal workspace",
    });
  }
  try {
    await assertDayFocusOn(ctx.userId);
  } catch (error) {
    return dayFocusFailure(error);
  }
  return null;
}

function dayFocusFailure(error: unknown): McpToolResult {
  if (error instanceof DayFocusError) {
    return toolError({
      status: error.status,
      error: error.code,
      message: error.message,
      ...error.details,
    });
  }
  throw error;
}

/** Only an agent connection (hub token) is an "agent" for focus writes. */
const focusActor = (ctx: McpToolContext) =>
  ctx.auth.kind === "agent" ? ("agent" as const) : ("person" as const);

function focusZodFailure(error: z.ZodError): McpToolResult {
  const tooMany = error.issues.some((i) => i.message.startsWith("At most"));
  return toolError({
    status: 400,
    error: tooMany ? "too_many" : "invalid_input",
    message: error.issues.map((i) => i.message).join("; "),
  });
}

/** The single MCP tool catalogue. The stdio bridge has no list of its own. */
/**
 * The day plan belongs to the person, not to a shared workspace: a call that
 * resolves to a shared workspace is refused. Returns an error result, or null
 * when the call may go on.
 */
async function dayPlanGate(
  ctx: McpToolContext,
  mode: "read" | "write"
): Promise<McpToolResult | null> {
  const access =
    mode === "read" ? await readAccess(ctx) : await writeAccess(ctx);
  if ("error" in access) return access.error;
  if (access.workspace.workspaceKind !== WorkspaceKind.PERSONAL) {
    return toolError({
      status: 400,
      error: "The day plan belongs to the personal workspace",
    });
  }
  return null;
}

function dayPlanFailure(error: unknown): McpToolResult {
  if (error instanceof DayPlanError) {
    return toolError({
      status: error.status,
      error: error.code,
      message: error.message,
      ...error.details,
    });
  }
  throw error;
}

const planDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe("yyyy-MM-dd, the day the plan is for.");

export const MCP_TOOLS: McpTool[] = [
  defineTool({
    name: "needt_search",
    description:
      "Search everything in the active Needt workspace — tasks, projects, calendar events, pages, habits and mail — by text. Returns ids and titles; read full objects with needt_get. Mail is searched only with the mail.read scope and only in the personal workspace. Private pages are never searched.",
    annotations: {
      title: "Search workspace",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    input: z.object({
      query: z.string().min(1).describe("Text to look for."),
      types: z
        .array(z.enum(SEARCHABLE_TYPES))
        .optional()
        .describe("Limit the search to these object types."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MCP_LIST_LIMIT_MAX)
        .default(10)
        .describe("Maximum results per type."),
      verbose: VERBOSE_FIELD,
    }),
    async invoke(ctx, args) {
      const access = await readAccess(ctx);
      if ("error" in access) return access.error;
      // Without mail.read, or outside the personal workspace, mail is simply
      // not searched (not an error): mail belongs to the person.
      const mailAllowed =
        ctx.auth.scopes.includes("mail.read") &&
        access.workspace.workspaceKind === WorkspaceKind.PERSONAL;
      const types = mailAllowed
        ? args.types
        : (args.types ?? [...SEARCHABLE_TYPES]).filter((t) => t !== "mail");
      const results = await searchWorkspace({
        userId: ctx.userId,
        workspace: access.workspace,
        query: args.query,
        take: args.limit,
        types,
        ai: true,
        withoutQuitHabits: ctx.withoutQuitHabits,
      });
      return toolResult({ results: args.verbose ? results : compact(results) });
    },
  }),
  defineTool({
    name: "needt_list",
    description:
      "List objects of one type from the active Needt workspace, newest first, with cursor pagination (pages: sort by updated, created, title, viewed or manual, with dir asc or desc). Types: task (rows carry roadmapStageId, the stage a task is a step of, and isMilestone; absent when null), project, event, calendar, page, habit, mail, moodboard, personal_time (lunch, walks, gym and other time kept for the person; tasks are never scheduled in it), goal (with progress; never scheduled). Answers are compact: a field that is null, empty or an internal column is left out (start, end, due date, completion, project and status always stay, null when unset); verbose: true returns every column.",
    annotations: {
      title: "List objects",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: (args) =>
      args.type === "mail" ? ["needt.read", "mail.read"] : ["needt.read"],
    input: z.object({
      type: z.enum(LIST_TYPES),
      limit: z.number().int().min(1).max(MCP_LIST_LIMIT_MAX).default(25),
      cursor: z
        .string()
        .optional()
        .describe("nextCursor from the previous page."),
      includeArchived: z
        .boolean()
        .optional()
        .describe(
          "Include archived tasks, projects, events, calendars, habits and goals."
        ),
      from: z
        .string()
        .optional()
        .describe("Events only: ISO 8601 lower bound on event end."),
      to: z
        .string()
        .optional()
        .describe("Events only: ISO 8601 upper bound on event start."),
      originPageId: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Tasks only: the ones that came from this page (a to-do ticked in a document)."
        ),
      kind: z
        .enum(["task", "idea", "any"])
        .optional()
        .describe(
          "Tasks only: task (default) lists tasks, idea lists the optional ideas (needt_list_ideas pages them by state), any lists both."
        ),
      sort: z
        .enum(PAGE_LIST_SORTS)
        .optional()
        .describe(
          "Pages only: updated, created, title, viewed (your last open) or manual (the drag order). Leave out for the default order (pinned first)."
        ),
      dir: z
        .enum(["asc", "desc"])
        .optional()
        .describe(
          "Pages only: direction for sort (updated, created and viewed default to desc; title and manual to asc)."
        ),
      verbose: VERBOSE_FIELD,
    }),
    async invoke(ctx, args) {
      const access = await readAccess(ctx);
      if ("error" in access) return access.error;
      const rows = await listRows(args.type, ctx, access.workspace, args);
      return toolResult(
        args.verbose ? rows : compactPage(rows, dropKeysFor(args.type))
      );
    },
  }),
  defineTool({
    name: "needt_get",
    description:
      "Read one object in full by type and id: task (with scheduled blocks and its subtasks in order, plus entry and dependsOnId, and for the Roadmap isMilestone, roadmapOrder and roadmapStageId, the stage it is a step of; absent when it is in none), project, event, calendar, page (with blocks), habit, or mail (metadata only: sender, subject, snippet, labels — no body), or moodboard (title and your access role), or goal (progress, subgoals, the tasks that count towards it, recent check-ins). Answers are compact: a field that is null, empty or an internal column is left out (start, end, due date, completion, project and status always stay, null when unset); verbose: true returns every column.",
    annotations: {
      title: "Get object",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: (args) =>
      args.type === "mail" ? ["needt.read", "mail.read"] : ["needt.read"],
    input: z.object({
      type: z.enum(LIST_TYPES),
      id: z.string().min(1),
      blocksFrom: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe(
          "Pages only: start at this block (0 is the first), to read on in a page whose answer was cut."
        ),
      verbose: VERBOSE_FIELD,
    }),
    async invoke(ctx, args) {
      const access = await readAccess(ctx);
      if ("error" in access) return access.error;
      const row = await getRow(args.type, args.id, ctx, access.workspace);
      if (!row) {
        return toolError({
          status: 404,
          error:
            args.type === "page"
              ? AI_PAGE_UNAVAILABLE
              : `${args.type} not found`,
        });
      }
      const shown = args.verbose
        ? row
        : compactRow(row, dropKeysFor(args.type));
      return toolResult(
        args.type === "page" && args.blocksFrom
          ? blocksFrom(shown, args.blocksFrom)
          : shown
      );
    },
  }),
  defineTool({
    name: "needt_create_task",
    description: `Create a task, with its subtasks in the same call. Needt runs the scheduler immediately and returns the task with its scheduled blocks and subtasks, and where: the screen the person finds it on, often tomorrow and not Today. Tell them that when you confirm. By default the scheduler picks the time, unless the person chose \"Just the day\" in Settings: then a task with neither start nor autoSchedule gets a day and no time, so leave both out unless they asked for a time. Give start to place the task at a time yourself and pin it there, or autoSchedule: false to keep it off the calendar. ${SUBTASK_GUIDANCE} Subtasks are plain titles (or { title, done }) and keep the order you give. Put the task in a project with projectId (from needt_list type project).`,
    annotations: {
      title: "Create task",
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
    input: z.object({
      title: z
        .string()
        .min(1)
        .describe("The closing step: what is true once everything is done."),
      description: z.string().optional(),
      icon: taskIconField.optional(),
      estimatedMinutes: z.number().int().min(1).optional(),
      deadline: z
        .string()
        .optional()
        .describe("ISO 8601 deadline, also used as due date."),
      dueDate: z
        .string()
        .optional()
        .describe(
          "The day to do it on (YYYY-MM-DD), when the person named a day and no time. Not a deadline."
        ),
      priorityLevel: priorityOrNone
        .optional()
        .describe("NONE leaves the task without a priority."),
      recurrenceRule: repeatRule.optional(),
      labelIds: labelIds.optional(),
      scheduleId: z
        .string()
        .min(1)
        .optional()
        .describe("Hours: the id of one of your work schedules."),
      energyRequired: energy.optional(),
      contextTag: z.string().optional(),
      projectId: z
        .string()
        .min(1)
        .optional()
        .describe("An active project in this workspace."),
      entry: entrySchema
        .optional()
        .describe("The very first small step, about two minutes."),
      fullTime: z
        .boolean()
        .optional()
        .describe(
          "Do for the full time: a focus session on it runs its whole length instead of ending when the task is ticked. Leave unset for auto (on for habit and repeating tasks)."
        ),
      subtasks: subtaskListSchema
        .optional()
        .describe(
          "Steps in the order they are done, after the entry step and before this task. Up to 30."
        ),
      dependsOnId: z
        .string()
        .min(1)
        .optional()
        .describe("Id of an existing open task this one cannot start before."),
      originPageId: z
        .string()
        .min(1)
        .optional()
        .describe(
          "A page in this workspace the task came from; the page's to-do and the task then tick together."
        ),
      goalId: z
        .string()
        .min(1)
        .optional()
        .describe(
          "The goal this task moves forward (needt_list type goal); its progress counts the task."
        ),
      milestone: z
        .boolean()
        .optional()
        .describe(
          "Make the task a stage (milestone) of its project's roadmap (needt_roadmap_get). Needs projectId."
        ),
      roadmapOrder: z
        .number()
        .int()
        .min(0)
        .max(10_000)
        .optional()
        .describe(
          "Its place among the project's stages (0 first). Leave out to follow the dependsOnId chain."
        ),
      roadmapStageId: z
        .string()
        .min(1)
        .optional()
        .describe(
          "The stage (a milestone task of the same project, from needt_roadmap_get) this task is a step of. Needs projectId; a stage cannot itself be a step."
        ),
      start: placementFields.start,
      autoSchedule: placementFields.autoSchedule.describe(
        "false keeps the scheduler off this task: it gets no time until you give it one. Leave it out to follow the person's New tasks setting (a time picked by the scheduler, or just a day). A task created with start is pinned and not auto-scheduled."
      ),
    }),
    invoke: (ctx, args) =>
      callRoute(ctx, createTaskPost, "/api/connect/tasks", "POST", args),
  }),
  defineTool({
    name: "needt_schedule",
    description:
      "Return the upcoming schedule. With run: true (default) Needt re-runs the scheduler first, which can move auto-scheduled tasks. Rows are compact, as in needt_list; a very long schedule is cut and says so.",
    annotations: {
      title: "Run scheduler",
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: (args) => (args.run ? ["needt.write"] : ["needt.read"]),
    input: z.object({ run: z.boolean().default(true) }),
    invoke: (ctx, args) =>
      args.run
        ? callRoute(
            ctx,
            schedulePost,
            "/api/connect/schedule",
            "POST",
            undefined,
            {},
            compactLists
          )
        : callRoute(
            ctx,
            scheduleGet,
            "/api/connect/schedule",
            "GET",
            undefined,
            {},
            compactLists
          ),
  }),
  defineTool({
    name: "needt_reschedule",
    description:
      "Re-run the scheduler and send the schedule.changed webhook if one is configured. With taskIds or scope it spreads those tasks over the coming days instead: each goes to the first day from today with room for it (working hours less events, personal time and what is already on that day). scope: today takes today's tasks with no time today, overdue the open tasks due before today. One that fits nowhere stays; the due day moves; the answer lists what moved and carries actionId for undo.",
    annotations: {
      title: "Reschedule tasks",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z.object({
      taskIds: z
        .array(z.string().min(1))
        .min(1)
        .max(100)
        .optional()
        .describe("Spread these tasks. Leave out to re-run the scheduler."),
      scope: z
        .enum(["today", "overdue"])
        .optional()
        .describe("Spread a set instead of naming tasks."),
      days: z
        .number()
        .int()
        .min(1)
        .max(14)
        .optional()
        .describe("Days to spread over, today included. Default 7."),
    }),
    invoke: (ctx, args) =>
      args.taskIds || args.scope
        ? callRoute(
            ctx,
            (req) =>
              opsPost(req, {
                params: Promise.resolve({ name: "task.spread" }),
              }),
            "/api/connect/ops/task.spread",
            "POST",
            args
          )
        : callRoute(ctx, reschedulePost, "/api/connect/reschedule", "POST"),
  }),
  defineTool({
    name: "needt_reschedule_preview",
    description:
      "Preview, keep or undo a re-plan of just the tasks you name (missed or overlapping ones go into the first free gap from now, inside working hours, around every other task and event; pinned tasks never move). action: preview with taskIds (up to 100) returns changes (each with a reason: missed or overlaps), skipped ids with why, unscheduled ones and a previewToken; nothing changes yet. action: apply with that token moves exactly those tasks and returns an undoToken; action: undo with it puts exactly those tasks back. Tokens last 15 minutes and are refused if the tasks or calendar changed meanwhile.",
    annotations: {
      title: "Preview a re-plan",
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
    input: z.object({
      action: z.enum(["preview", "apply", "undo"]),
      taskIds: z
        .array(z.string().min(1))
        .min(1)
        .max(100)
        .optional()
        .describe("preview only: the tasks to re-plan. Leave out for all."),
      token: z
        .string()
        .min(1)
        .optional()
        .describe("apply: the previewToken. undo: the undoToken."),
      via: z
        .enum(["chat", "fill", "home_missed"])
        .optional()
        .describe("Which Needt screen the preview came from. Leave it out."),
    }),
    invoke: (ctx, args) =>
      callRoute(
        ctx,
        reschedulePreviewPost,
        "/api/connect/reschedule-preview",
        "POST",
        args
      ),
  }),
  defineTool({
    name: "needt_control",
    description:
      "Change Needt projects, tasks, local calendars and events. Use action: overview to inspect the workspace. delete_* actions archive the object and require confirm: true; restore_* brings it back.",
    annotations: {
      title: "Control planner",
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: false,
    },
    // The overview only reads; every other action writes.
    scopes: (args) =>
      args.action === "overview" ? ["needt.read"] : ["needt.write"],
    input: z.object({
      action: z.enum(CONNECTOR_CONTROL_ACTIONS),
      id: z.string().optional(),
      title: z.string().optional(),
      name: z.string().optional(),
      description: z.string().optional(),
      status: z.string().optional(),
      color: z.string().optional(),
      icon: z.string().optional(),
      location: z.string().optional(),
      allDay: z.boolean().optional(),
      start: z.string().optional().describe("ISO 8601"),
      end: z.string().optional().describe("ISO 8601"),
      feedId: z.string().optional(),
      projectId: z.string().nullable().optional(),
      confirm: z.boolean().optional(),
    }),
    invoke: (ctx, args) =>
      callRoute(
        ctx,
        controlPost,
        "/api/connect/control",
        "POST",
        args,
        {},
        args.action === "overview" ? compactLists : undefined
      ),
  }),
];

const isoDate = z.string().min(1);
const pageText = z
  .string()
  .min(1)
  .max(PAGE_TEXT_MAX_LENGTH)
  .describe(
    "Body text. Markdown headings (#, ##, ###), -, 1. and - [ ] lists, > quotes, ``` code and --- rules become blocks; inline formatting stays as text."
  );
const pageFormat = z
  .enum(["markdown", "plain"])
  .default("markdown")
  .describe("plain: one paragraph per line.");

async function updateTask(
  ctx: McpToolContext,
  taskId: string,
  patch: TaskFieldPatch
): Promise<McpToolResult> {
  const access = await writeAccess(ctx);
  if ("error" in access) return access.error;
  const result = await updateTaskFields({
    userId: ctx.userId,
    workspace: access.workspace,
    taskId,
    patch,
  });
  return result.ok
    ? toolResult({
        changed: result.changed,
        task: result.task,
        ...(result.recurringAlreadyDone && {
          recurringAlreadyDone: result.recurringAlreadyDone,
          note: "Not completed again: this repeating task was already completed today. It comes due next on nextDueDate.",
        }),
      })
    : toolError({ status: result.status, error: result.error });
}

/** Page write-path refusals the caller can act on, as tool errors. */
function pageWriteError(error: unknown): McpToolResult {
  if (error instanceof PageCollaborationActiveError) {
    return toolError({
      status: 409,
      error:
        "This page is open for live editing in Needt. Try again once it is closed.",
    });
  }
  if (error instanceof PageRevisionConflictError) {
    return toolError({
      status: 409,
      error: "The page changed while writing. Try again.",
    });
  }
  if (error instanceof Error && error.message === "Parent page not found") {
    return toolError({ status: 404, error: error.message });
  }
  if (error instanceof Error && error.message === "Page has too many blocks") {
    return toolError({ status: 413, error: error.message });
  }
  throw error;
}

/** Page and table refusals of the table tools, as tool errors. */
function tableError(error: unknown): McpToolResult {
  if (error instanceof TableInputError) {
    return toolError({ status: 400, error: error.message });
  }
  if (error instanceof TableNotFoundError) {
    return toolError({ status: 404, error: error.message });
  }
  if (
    error instanceof TableConflictError ||
    error instanceof LiveTableUncertainError
  ) {
    return toolError({ status: 409, error: error.message });
  }
  return pageWriteError(error);
}

const tableId = z
  .string()
  .min(1)
  .describe("Table id, from needt_get_table or needt_create_table.");

const tableColumn = z
  .object({
    name: z.string().min(1).max(TABLE_MAX_NAME_LENGTH).describe("Header."),
    type: z
      .enum(TABLE_COLUMN_TYPES)
      .default("text")
      .describe(
        "select is a coloured label (give options); checkbox takes true/false; date is YYYY-MM-DD; url starts with http."
      ),
    options: z
      .array(z.string().min(1).max(120))
      .max(TABLE_MAX_OPTIONS)
      .optional()
      .describe("The labels of a select column, in order."),
  })
  .strict();

const tableValue = z.union([
  z.string().max(TABLE_MAX_CELL_LENGTH),
  z.number(),
  z.boolean(),
  z.null(),
]);

const tableRow = z.union([
  z.array(tableValue).max(TABLE_MAX_COLUMNS),
  z.record(z.string(), tableValue),
]);

const TABLE_ROWS_HELP =
  'Each row is a list in column order, or an object keyed by column name. "" or null leaves a cell empty.';

const tableRows = () => z.array(tableRow).max(TABLE_MAX_ROWS_PER_WRITE);

function pageSummary(
  written: {
    id: string;
    title: string;
    parentId: string | null;
    contentRevision: number;
    blocks: unknown[];
  },
  appendedBlocks: number
) {
  return {
    id: written.id,
    title: written.title,
    parentId: written.parentId,
    contentRevision: written.contentRevision,
    blockCount: written.blocks.length,
    appendedBlocks,
  };
}

const WRITE_TOOLS: McpTool[] = [
  defineTool(
    {
      name: "needt_update_task",
      description:
        "Change a task: title, description, dueDate, deadline, estimatedMinutes, priority (NONE clears it), energy, status, projectId, goalId (the goal it moves forward; null unlinks), entry (its first step), entryDone (tick or untick that first step), fullTime (do for the full time), dependsOnId (the one open task it waits on), milestone (true makes it a stage of its project's roadmap, false takes it off), roadmapOrder (its place among the stages; null = after the ordered ones), roadmapStageId (the stage of the same project it is a step of; null takes it out; moving it to another project clears it), originPageId (the page it came from), recurrenceRule (an RRULE; null stops the repeat), labelIds (the full set of labels) or scheduleId (its work hours). Place it yourself with start (a time; the task is pinned there and the scheduler leaves it), pin it where it already is with pinned: true, or hand it back to the scheduler with pinned: false; autoSchedule: false keeps the scheduler off it. Only these fields are accepted. Files are added with needt_attach_file. Subtasks are changed with needt_add_subtasks and needt_complete_subtask. Needt re-runs the scheduler afterwards; pinned tasks stay put. This changes one task and re-runs the scheduler each time: for more than about 5 tasks use needt_bulk (task.update steps, one write, one undo) instead of calling this repeatedly.",
      annotations: {
        title: "Update task",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z
        .object({
          id: z.string().min(1).describe("Task id."),
          kind: z
            .enum(["task", "idea"])
            .optional()
            .describe(
              "idea turns the task into an idea (optional, never late: its due date, schedule and reminders are cleared and the answer's actionId undoes it); task turns an idea back into a plain task. Send it alone."
            ),
          ...taskUpdateFields,
        })
        .strict(),
      async invoke(ctx, args) {
        const { id, kind, ...body } = args;
        if (kind) {
          if (Object.values(body).some((value) => value !== undefined)) {
            return toolError({
              status: 400,
              error: "Change kind on its own, without other fields",
            });
          }
          return goalOp(ctx, "idea.convert", { taskId: id, to: kind });
        }
        const parsed = taskFieldPatchFrom(body);
        if (!parsed.ok) return toolError({ status: 400, error: parsed.error });
        return updateTask(ctx, id, parsed.patch);
      },
    },
    ["tasks-updated"]
  ),
  defineTool(
    {
      name: "needt_create_idea",
      description:
        'Save an idea: something optional to read, watch or try ("check the AI agents news"). It has no due date or schedule and is never overdue; Needt offers it now and then, at most 2 a day, as a card the person can take or skip. A date or schedule is refused. Put it in a project with projectId. Answers with the idea and actionId for undo. To make an existing task an idea use needt_update_task with kind: idea.',
      annotations: {
        title: "Create idea",
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      input: z
        .object({
          title: z.string().min(1).max(160),
          notes: z.string().max(20000).optional(),
          projectId: z
            .string()
            .min(1)
            .optional()
            .describe("An active project in this workspace."),
          estimateMinutes: z
            .number()
            .int()
            .min(5)
            .max(1440)
            .optional()
            .describe("How long taking it is planned for (30 when unset)."),
          priority: priorityOrNone.optional(),
          labelIds: labelIds.optional(),
        })
        .strict(),
      invoke: (ctx, args) => {
        const { labelIds: tagIds, ...rest } = args;
        return goalOp(ctx, "idea.create", {
          ...rest,
          ...(tagIds ? { tagIds } : {}),
        });
      },
    },
    ["tasks-updated"]
  ),
  defineTool({
    name: "needt_list_ideas",
    description:
      "List the person's ideas (optional things offered as cards, never late), with cursor pagination. state: ready (can be offered now, default), snoozed (skipped, hidden for 7 days) or all (archived ones too).",
    annotations: {
      title: "List ideas",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: () => ["needt.read"],
    input: z
      .object({
        state: z.enum(["ready", "snoozed", "all"]).optional(),
        query: z.string().min(1).max(200).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        cursor: z.string().min(1).optional(),
      })
      .strict(),
    invoke: (ctx, args) => goalOp(ctx, "idea.list", args),
  }),
  defineTool(
    {
      name: "needt_take_idea",
      description:
        "Take an idea: it becomes an open task, placed by the scheduler in the first free slot today from now (or on the first later day with room), with no due date. Answers with the task, where it was placed and actionId; undo makes it an idea again.",
      annotations: {
        title: "Take idea",
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      input: z.object({ id: z.string().min(1).describe("Idea id.") }).strict(),
      invoke: (ctx, args) => goalOp(ctx, "idea.take", { taskId: args.id }),
    },
    ["tasks-updated"]
  ),
  defineTool(
    {
      name: "needt_skip_idea",
      description:
        "Skip an idea: it is hidden for 7 days; the 3rd skip archives it (still listed with state all). Answers with actionId for undo.",
      annotations: {
        title: "Skip idea",
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      input: z.object({ id: z.string().min(1).describe("Idea id.") }).strict(),
      invoke: (ctx, args) => goalOp(ctx, "idea.skip", { taskId: args.id }),
    },
    ["tasks-updated"]
  ),
  defineTool({
    name: "needt_attach_file",
    description:
      "Attach a file to a task: an image (JPEG, PNG, WebP, GIF) or a PDF, up to 4 MB, ten per task. contentBase64 holds the file's bytes; the type is read from them, not from the name. The undo id comes back in the answer.",
    annotations: {
      title: "Attach file",
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
    input: z
      .object({
        taskId: z.string().min(1),
        name: z.string().min(1).max(240).describe("File name to show."),
        contentBase64: z.string().min(1),
      })
      .strict(),
    invoke: (ctx, args) =>
      callRoute(
        ctx,
        (req) =>
          opsPost(req, { params: Promise.resolve({ name: "task.attach" }) }),
        "/api/connect/ops/task.attach",
        "POST",
        args
      ),
  }),
  defineTool({
    name: "needt_remove_attachment",
    description:
      "Remove a file from a task. The file is deleted and cannot be brought back, so it needs confirm: true. Attachment ids are in needt_get type task.",
    annotations: {
      title: "Remove attachment",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z
      .object({
        taskId: z.string().min(1),
        attachmentId: z.string().min(1),
        confirm: z.boolean().optional(),
      })
      .strict(),
    invoke: (ctx, args) => {
      if (args.confirm !== true) {
        return Promise.resolve(
          toolError({
            status: 400,
            error: "Removing a file cannot be undone. Pass confirm: true.",
          })
        );
      }
      return callRoute(
        ctx,
        (req) =>
          opsPost(req, { params: Promise.resolve({ name: "task.detach" }) }),
        "/api/connect/ops/task.detach",
        "POST",
        { taskId: args.taskId, attachmentId: args.attachmentId }
      );
    },
  }),
  defineTool(
    {
      name: "needt_add_subtasks",
      description: `Add subtasks to an existing task, after the ones it already has. ${SUBTASK_GUIDANCE} Returns the new subtasks in order. Ticking them is needt_complete_subtask; the task itself is closed last with needt_complete_task.`,
      annotations: {
        title: "Add subtasks",
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      input: z
        .object({
          taskId: z.string().min(1).describe("Task id (the closing step)."),
          subtasks: subtaskListSchema
            .min(1)
            .describe("Steps in the order they are done."),
        })
        .strict(),
      async invoke(ctx, args) {
        const access = await writeAccess(ctx);
        if ("error" in access) return access.error;
        const result = await appendSubtasks({
          userId: ctx.userId,
          workspace: access.workspace,
          taskId: args.taskId,
          subtasks: normalizeSubtasks(args.subtasks),
        });
        return result.ok
          ? toolResult({ subtasks: result.subtasks })
          : toolError({ status: result.status, error: result.error });
      },
    },
    ["tasks-updated"]
  ),
  defineTool(
    {
      name: "needt_complete_subtask",
      description:
        "Tick a subtask done, or not done with done: false. Safe to repeat. The answer says allDone: true when no subtask is left open; then the task itself is the last step, so close it with needt_complete_task.",
      annotations: {
        title: "Complete subtask",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z
        .object({
          taskId: z.string().min(1).describe("Task id the subtask belongs to."),
          subtaskId: z
            .string()
            .min(1)
            .describe("Subtask id, from needt_get type task."),
          done: z.boolean().default(true),
        })
        .strict(),
      async invoke(ctx, args) {
        const access = await writeAccess(ctx);
        if ("error" in access) return access.error;
        const result = await setSubtaskDone({
          userId: ctx.userId,
          workspace: access.workspace,
          taskId: args.taskId,
          subtaskId: args.subtaskId,
          done: args.done,
        });
        return result.ok
          ? toolResult({
              subtask: result.subtask,
              open: result.open,
              allDone: result.allDone,
            })
          : toolError({ status: result.status, error: result.error });
      },
    },
    ["tasks-updated"]
  ),
  defineTool(
    {
      name: "needt_complete_task",
      description: `Mark a task done, or not done with done: false. Safe to repeat: a task already in that state is returned unchanged. Completing a recurring task moves it to its next occurrence. For several tasks pass ids (up to ${BATCH_MAX_ITEMS}) instead of id: one call, one write, one actionId for needt_undo; tasks that cannot be changed are listed as failed.`,
      annotations: {
        title: "Complete task",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z.object({
        id: z.string().min(1).optional().describe("Task id."),
        ids: z
          .array(z.string().min(1))
          .max(BATCH_MAX_ITEMS)
          .optional()
          .describe("Several task ids, done in one call."),
        done: z.boolean().default(true),
      }),
      invoke: (ctx, args) => {
        if (args.ids?.length) {
          const ids = [
            ...new Set([...args.ids, ...(args.id ? [args.id] : [])]),
          ];
          return goalOp(ctx, "batch.run", {
            onError: "skip",
            operations: ids.map((taskId) => ({
              op: args.done ? "task.complete" : "task.uncomplete",
              input: { taskId },
            })),
          });
        }
        if (!args.id) {
          return Promise.resolve(
            toolError({ status: 400, error: "Pass id, or ids for several." })
          );
        }
        return updateTask(ctx, args.id, {
          status: args.done ? TaskStatus.COMPLETED : TaskStatus.TODO,
        });
      },
    },
    ["tasks-updated"]
  ),
  defineTool(
    {
      name: "needt_create_event",
      description:
        "Create an event in a Needt calendar (the first one when feedId is omitted; synced Google, Outlook and CalDAV calendars are refused). Events are personal, so this works in the personal workspace only.",
      annotations: {
        title: "Create calendar event",
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      input: z.object({
        title: z.string().min(1).max(500),
        start: isoDate.describe("ISO 8601 start."),
        end: isoDate.describe("ISO 8601 end, after start."),
        allDay: z.boolean().optional(),
        location: z.string().max(1000).optional(),
        description: z.string().max(20_000).optional(),
        feedId: z
          .string()
          .min(1)
          .optional()
          .describe("A Needt calendar id from needt_list type calendar."),
      }),
      async invoke(ctx, args) {
        const access = await writeAccess(ctx);
        if ("error" in access) return access.error;
        if (access.workspace.workspaceKind !== WorkspaceKind.PERSONAL) {
          return toolError({
            status: 403,
            error:
              "Personal calendar actions are unavailable in shared workspaces.",
          });
        }
        const created = await createLocalEvent(ctx.userId, args);
        return created.ok
          ? toolResult(created.event)
          : toolError({ status: created.status, error: created.error });
      },
    },
    ["calendar-updated"]
  ),
  defineTool({
    name: "needt_create_personal_time",
    description:
      "Keep time for the person: lunch, break, walk, dinner, gym, party, rest or a custom block. No task is ever scheduled inside it. Give start (ISO 8601) and end or minutes (a preset kind has a usual length); rrule repeats it (e.g. FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR). Needt keeps it; nothing is written to Google or iCloud. Personal workspace only. The answer carries actionId for undo.",
    annotations: {
      title: "Create personal time",
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
    input: z.object({
      kind: z
        .enum([
          "lunch",
          "break",
          "walk",
          "dinner",
          "gym",
          "party",
          "rest",
          "custom",
        ])
        .optional(),
      title: z.string().min(1).max(120).optional(),
      emoji: z.string().min(1).max(16).optional(),
      color: z.enum(["info", "success", "neutral"]).optional(),
      start: isoDate.describe("ISO 8601 start."),
      end: isoDate.optional().describe("ISO 8601 end, after start."),
      minutes: z.number().int().min(5).max(1440).optional(),
      rrule: repeatRule.optional(),
    }),
    invoke: (ctx, args) =>
      callRoute(
        ctx,
        (req) =>
          opsPost(req, {
            params: Promise.resolve({ name: "personal.create" }),
          }),
        "/api/connect/ops/personal.create",
        "POST",
        args
      ),
  }),
  defineTool({
    name: "needt_mark_event_personal",
    description:
      "Mark a calendar event (synced or your own) as personal time. Needt keeps a block linked to it, so no task is scheduled over it and it follows the event if it moves. The event itself is not changed. Find the id with needt_list type event.",
    annotations: {
      title: "Mark event as personal time",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z.object({
      eventId: z.string().min(1),
      kind: z
        .enum(["lunch", "break", "walk", "dinner", "gym", "party", "rest"])
        .optional(),
      title: z.string().min(1).max(120).optional(),
    }),
    invoke: (ctx, args) =>
      callRoute(
        ctx,
        (req) =>
          opsPost(req, {
            params: Promise.resolve({ name: "personal.mark_event" }),
          }),
        "/api/connect/ops/personal.mark_event",
        "POST",
        args
      ),
  }),
  defineTool({
    name: "needt_update_personal_time",
    description:
      "Change a personal time block: title, emoji, tint (info, success, neutral), start, end or rrule (null stops the repeat). The answer carries actionId for undo.",
    annotations: {
      title: "Update personal time",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z.object({
      id: z.string().min(1).describe("Personal time block id."),
      title: z.string().min(1).max(120).optional(),
      emoji: z.string().min(1).max(16).nullable().optional(),
      color: z.enum(["info", "success", "neutral"]).nullable().optional(),
      start: isoDate.optional(),
      end: isoDate.optional(),
      rrule: repeatRule.nullable().optional(),
    }),
    invoke: (ctx, { id, ...rest }) =>
      callRoute(
        ctx,
        (req) =>
          opsPost(req, {
            params: Promise.resolve({ name: "personal.update" }),
          }),
        "/api/connect/ops/personal.update",
        "POST",
        { blockId: id, ...rest }
      ),
  }),
  defineTool({
    name: "needt_delete_personal_time",
    description:
      "Remove a personal time block (a repeat goes entirely). It is kept, so the actionId in the answer undoes it. The linked calendar event, if any, is untouched.",
    annotations: {
      title: "Delete personal time",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z.object({ id: z.string().min(1).describe("Block id.") }),
    invoke: (ctx, args) =>
      callRoute(
        ctx,
        (req) =>
          opsPost(req, {
            params: Promise.resolve({ name: "personal.delete" }),
          }),
        "/api/connect/ops/personal.delete",
        "POST",
        { blockId: args.id }
      ),
  }),
  defineTool(
    {
      name: "needt_create_page",
      description:
        "Create a page in the active workspace, optionally under a parent page you can edit (never one in a private tree), with an optional Markdown or plain-text body.",
      annotations: {
        title: "Create page",
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      input: z.object({
        title: z.string().min(1).max(240),
        body: pageText.optional(),
        format: pageFormat,
        parentId: z.string().min(1).optional().describe("Parent page id."),
      }),
      async invoke(ctx, args) {
        const access = await writeAccess(ctx);
        if ("error" in access) return access.error;
        const actor = mcpPageActor(ctx, access.workspace);
        const blocks = args.body
          ? pageBlocksFromText(args.body, args.format)
          : [];
        try {
          const created = await createPage(actor, {
            title: args.title,
            parentId: args.parentId ?? null,
            createdBy: PageAuthor.AI,
          });
          const written = blocks.length
            ? await writePageBlocks(
                actor,
                created.id,
                blocks.map((block, index) => ({
                  ...block,
                  position: (index + 1) * 1024,
                })),
                PageAuthor.AI,
                1,
                created.contentRevision
              )
            : created;
          return toolResult(pageSummary(written ?? created, blocks.length));
        } catch (error) {
          return pageWriteError(error);
        }
      },
    },
    ["docs-updated"]
  ),
  defineTool(
    {
      name: "needt_append_page",
      description:
        "Append Markdown or plain text to the end of a page you can edit. A Markdown pipe table becomes a table (for typed columns use needt_create_table). Earlier content is kept, and the previous version stays in the page history. Pages in a private tree cannot be edited.",
      annotations: {
        title: "Append to page",
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      input: z.object({
        id: z.string().min(1).describe("Page id."),
        text: pageText,
        format: pageFormat,
      }),
      async invoke(ctx, args) {
        const access = await writeAccess(ctx);
        if ("error" in access) return access.error;
        const blocks = pageBlocksFromText(args.text, args.format);
        if (blocks.length === 0) {
          return toolError({ status: 400, error: "text has no content" });
        }
        try {
          const written = await appendPageBlocks(
            mcpPageActor(ctx, access.workspace),
            args.id,
            blocks,
            PageAuthor.AI
          );
          if (!written) {
            return toolError({
              status: 404,
              error: AI_PAGE_NOT_EDITABLE,
            });
          }
          return toolResult(pageSummary(written, blocks.length));
        } catch (error) {
          return pageWriteError(error);
        }
      },
    },
    ["docs-updated"]
  ),
  defineTool(
    {
      name: "needt_create_table",
      description:
        "Add a table with typed columns at the end of a page you can edit (pageId), or on a new page (title). Give exactly one of the two. Rows may be filled right away; more are added with needt_add_table_rows. Pages in a private tree cannot be edited.",
      annotations: {
        title: "Create table",
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      input: z
        .object({
          pageId: z.string().min(1).optional().describe("Existing page id."),
          title: z
            .string()
            .min(1)
            .max(240)
            .optional()
            .describe("Title of a new page to put the table on."),
          columns: z.array(tableColumn).min(1).max(TABLE_MAX_COLUMNS),
          rows: tableRows().describe(TABLE_ROWS_HELP).optional(),
        })
        .strict(),
      async invoke(ctx, args) {
        if (Boolean(args.pageId) === Boolean(args.title)) {
          return toolError({
            status: 400,
            error: "Give either pageId or title for a new page",
          });
        }
        const access = await writeAccess(ctx);
        if ("error" in access) return access.error;
        try {
          const table = await createPageTable(
            mcpPageActor(ctx, access.workspace),
            args,
            PageAuthor.AI
          );
          return table
            ? toolResult(table)
            : toolError({ status: 404, error: AI_PAGE_NOT_EDITABLE });
        } catch (error) {
          return tableError(error);
        }
      },
    },
    ["docs-updated"]
  ),
  defineTool(
    {
      name: "needt_add_table_rows",
      description:
        "Add rows after the last row of a table in a page. Every value must fit its column's type; one bad value adds nothing and the answer says which. Rows already there, blank ones too, are kept: fill a blank one with needt_update_table_row. Works while the person has the page open.",
      annotations: {
        title: "Add table rows",
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      input: z
        .object({
          pageId: z.string().min(1).describe("Page id."),
          tableId,
          rows: tableRows().min(1).describe(TABLE_ROWS_HELP),
        })
        .strict(),
      async invoke(ctx, args) {
        const access = await writeAccess(ctx);
        if ("error" in access) return access.error;
        try {
          const table = await appendPageTableRows(
            mcpPageActor(ctx, access.workspace),
            args.pageId,
            args.tableId,
            args.rows,
            PageAuthor.AI
          );
          return table
            ? toolResult(table)
            : toolError({ status: 404, error: AI_PAGE_NOT_EDITABLE });
        } catch (error) {
          return tableError(error);
        }
      },
    },
    ["docs-updated"]
  ),
  defineTool(
    {
      name: "needt_update_table_row",
      description:
        'Change cells of one table row. row counts from 1 (the header is not a row). values as an object changes only the named columns; as a list it sets columns from the left. "" or null empties a cell. People can reorder rows, so pass expect with a value or two the row holds now: the change is refused if they no longer match. The previous version stays in the page history.',
      annotations: {
        title: "Update table row",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z
        .object({
          pageId: z.string().min(1).describe("Page id."),
          tableId,
          row: z.number().int().min(1).describe("Row number, from 1."),
          values: tableRow,
          expect: tableRow
            .optional()
            .describe("Values the row must still hold."),
        })
        .strict(),
      async invoke(ctx, args) {
        const access = await writeAccess(ctx);
        if ("error" in access) return access.error;
        try {
          const table = await updatePageTableRow(
            mcpPageActor(ctx, access.workspace),
            args.pageId,
            args.tableId,
            { row: args.row, values: args.values, expect: args.expect },
            PageAuthor.AI
          );
          return table
            ? toolResult(table)
            : toolError({ status: 404, error: AI_PAGE_NOT_EDITABLE });
        } catch (error) {
          return tableError(error);
        }
      },
    },
    ["docs-updated"]
  ),
  defineTool({
    name: "needt_get_table",
    description:
      "Read the tables of a page. Without tableId: each table's id, columns (name, type, select options) and row count. With tableId: its rows as plain text, in column order; page through a long one with offset and limit. Pages in a private tree are not readable.",
    annotations: {
      title: "Read table",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    input: z
      .object({
        pageId: z.string().min(1).describe("Page id."),
        tableId: tableId.optional(),
        offset: z.number().int().min(0).optional().describe("Rows to skip."),
        limit: z.number().int().min(1).max(200).optional(),
      })
      .strict(),
    async invoke(ctx, args) {
      const access = await readAccess(ctx);
      if ("error" in access) return access.error;
      const actor = mcpPageActor(ctx, access.workspace);
      try {
        const found = args.tableId
          ? await getPageTable(actor, args.pageId, args.tableId, {
              offset: args.offset,
              limit: args.limit ?? 100,
            })
          : await listPageTables(actor, args.pageId);
        return found
          ? toolResult(found)
          : toolError({ status: 404, error: AI_PAGE_UNAVAILABLE });
      } catch (error) {
        return tableError(error);
      }
    },
  }),
  defineTool(
    {
      name: "needt_update_page",
      description:
        "Change a page you can edit: title, icon (null clears it), pinned (shows it in Pinned), projectId (null removes it from its project) or position (manual order, lower comes first). Give at least one. The body is changed with needt_append_page. Pages in a private tree cannot be edited.",
      annotations: {
        title: "Update page",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z
        .object({
          id: z.string().min(1).describe("Page id."),
          title: z.string().trim().min(1).max(240).optional(),
          icon: z
            .string()
            .max(32)
            .nullable()
            .optional()
            .describe("An emoji or short icon name; null clears it."),
          pinned: z.boolean().optional().describe("Pin or unpin the page."),
          projectId: z
            .string()
            .min(1)
            .nullable()
            .optional()
            .describe("File the page under this project; null removes it."),
          position: z.number().finite().optional(),
        })
        .strict()
        .refine((value) => Object.keys(value).length > 1, {
          message: "Give at least one field to change",
        }),
      async invoke(ctx, args) {
        const access = await writeAccess(ctx);
        if ("error" in access) return access.error;
        const actor = mcpPageActor(ctx, access.workspace);
        try {
          if (!(await getPage(actor, args.id))) {
            return toolError({ status: 404, error: AI_PAGE_NOT_EDITABLE });
          }
          const updated = await updatePage(actor, args.id, {
            title: args.title,
            icon: args.icon,
            isFavorite: args.pinned,
            projectId: args.projectId,
            position: args.position,
          });
          if (!updated) {
            return toolError({ status: 404, error: AI_PAGE_NOT_EDITABLE });
          }
          return toolResult({
            id: updated.id,
            title: updated.title,
            icon: updated.icon,
            pinned: updated.isFavorite,
            projectId: updated.projectId,
            position: updated.position,
            parentId: updated.parentId,
          });
        } catch (error) {
          if (error instanceof Error && error.message === "Project not found") {
            return toolError({ status: 404, error: error.message });
          }
          return pageWriteError(error);
        }
      },
    },
    ["docs-updated"]
  ),
  defineTool(
    {
      name: "needt_duplicate_page",
      description:
        'Copy a page you can read: the copy is titled "Copy of …" and keeps the icon, cover, look, parent page, project and every block of the body. Pages in a private tree cannot be copied.',
      annotations: {
        title: "Duplicate page",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      input: z.object({ id: z.string().min(1).describe("Page id.") }).strict(),
      async invoke(ctx, args) {
        const access = await writeAccess(ctx);
        if ("error" in access) return access.error;
        try {
          const copy = await duplicatePage(
            mcpPageActor(ctx, access.workspace),
            args.id
          );
          if (!copy) {
            return toolError({ status: 404, error: AI_PAGE_NOT_EDITABLE });
          }
          return toolResult({
            id: copy.id,
            title: copy.title,
            parentId: copy.parentId,
            projectId: copy.projectId,
            blockCount: copy.blocks.length,
            copiedFrom: args.id,
          });
        } catch (error) {
          return pageWriteError(error);
        }
      },
    },
    ["docs-updated"]
  ),
  defineTool(
    {
      name: "needt_log_habit",
      description:
        "Mark a habit kept for a day (today in your time zone by default), or not kept with kept: false. Safe to repeat. Future days are refused.",
      annotations: {
        title: "Log habit",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z.object({
        id: z.string().min(1).describe("Habit id."),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("yyyy-MM-dd in your time zone; today when omitted."),
        kept: z.boolean().default(true),
      }),
      async invoke(ctx, args) {
        const access = await writeAccess(ctx);
        if ("error" in access) return access.error;
        try {
          const result = await setHabitCompletionToday({
            userId: ctx.userId,
            workspace: access.workspace,
            habitId: args.id,
            completed: args.kept,
            dateKey: args.date,
          });
          if (!result) {
            return toolError({ status: 404, error: "Habit not found" });
          }
          return toolResult({
            habitId: result.habitId,
            date: result.date,
            kept: result.completed,
          });
        } catch (error) {
          if (error instanceof HabitCompletionDateError) {
            return toolError({ status: 400, error: error.message });
          }
          throw error;
        }
      },
    },
    ["tasks-updated"]
  ),
  defineTool(
    {
      name: "needt_habit_event",
      description:
        "Log something that happened on a QUIT habit (something the person is stopping): an urge, an urge resisted, a relapse (restarts the clean streak) or a milestone. Only for habits whose kind is QUIT. Pro, and only while quit habits are switched on for the account. at defaults to now; it cannot be in the future. Keep note and tag to the person's own words, never judgement.",
      annotations: {
        title: "Log habit event",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      input: z.object({
        id: z.string().min(1).describe("Habit id (a QUIT habit)."),
        type: z.enum(["URGE", "RESISTED", "RELAPSE", "MILESTONE"]),
        at: z
          .string()
          .min(1)
          .optional()
          .describe("ISO 8601 date and time it happened; now when omitted."),
        tag: z
          .string()
          .trim()
          .min(1)
          .max(64)
          .optional()
          .describe('What set it off, one word ("stress", "coffee").'),
        intensity: z.number().int().min(1).max(5).optional(),
        note: z.string().trim().max(1000).optional(),
      }),
      async invoke(ctx, args) {
        const gate = await quitGate(ctx.userId);
        if (gate) return toolError(quitGateError(gate));
        const access = await writeAccess(ctx);
        if ("error" in access) return access.error;
        const at = args.at ? newDate(args.at) : undefined;
        if (at && Number.isNaN(at.getTime())) {
          return toolError({
            status: 400,
            error: "at must be an ISO 8601 date",
          });
        }
        try {
          const event = await recordHabitEvent({
            userId: ctx.userId,
            workspace: access.workspace,
            habitId: args.id,
            event: {
              type: args.type,
              at,
              tag: args.tag,
              intensity: args.intensity,
              note: args.note,
            },
          });
          return toolResult({
            id: event.id,
            habitId: event.habitId,
            type: event.type,
            at: event.at.toISOString(),
          });
        } catch (error) {
          if (error instanceof QuitHabitEventError) {
            return toolError({ status: error.status, error: error.message });
          }
          throw error;
        }
      },
    },
    ["tasks-updated"]
  ),
  defineTool({
    name: "needt_habit_quit_summary",
    description:
      "Where a QUIT habit stands: current and best clean streak in days, total clean days, the next milestone (1, 3, 7, 14, 30, 90, 365), event counts, the most used urge tags and when urges happen (by hour and weekday in the person's time zone). Readable on any plan while quit habits are switched on for the account.",
    annotations: {
      title: "Quit habit summary",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z.object({
      id: z.string().min(1).describe("Habit id (a QUIT habit)."),
    }),
    async invoke(ctx, args) {
      const gate = await quitReadGate(ctx.userId);
      if (gate) return toolError(quitGateError(gate));
      const access = await readAccess(ctx);
      if ("error" in access) return access.error;
      const summary = await getQuitSummary({
        userId: ctx.userId,
        workspace: access.workspace,
        habitId: args.id,
      });
      if (!summary) {
        return toolError({ status: 404, error: "Quit habit not found" });
      }
      return toolResult(summary);
    },
  }),
  defineTool({
    name: "needt_list_memories",
    description:
      'What Needt has learned about the person ("Let Needt learn about me"): each line with its kind, source (chat, habit, document, mail) and dates, and whether the switch is on. Readable with the switch off; while it is off nothing here is used. The switch itself is turned on or off only in the app.',
    annotations: {
      title: "List memories",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    input: z.object({}),
    async invoke(ctx) {
      const access = await readAccess(ctx);
      if ("error" in access) return access.error;
      const [enabled, memories] = await Promise.all([
        isLearningEnabled(ctx.userId),
        listAgentMemories(ctx.userId, access.workspace.workspaceId),
      ]);
      return toolResult({ enabled, memories: memories.map(publicMemory) });
    },
  }),
  defineTool({
    name: "needt_remember",
    description:
      'Save one durable line about the person (a stated preference, a pattern, a goal or a stable fact) so Needt and later chats can use it. Use it when the person tells you something lasting about how they work or what they want. A near-identical line is updated instead of added. Never save secrets or credentials, health data, other people\'s personal data, or one-off details. Needs "Let Needt learn about me" on, which is switched only in the app. Remove lines with needt_forget_memory.',
    annotations: {
      title: "Remember",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z.object({
      content: z.string().trim().min(1).max(500),
      kind: z
        .enum(["preference", "pattern", "goal", "fact"])
        .default("preference"),
    }),
    async invoke(ctx, args) {
      const access = await writeAccess(ctx);
      if ("error" in access) return access.error;
      try {
        const result = await rememberFromAssistant(
          ctx.userId,
          access.workspace.workspaceId,
          args
        );
        return toolResult(assistantMemoryResult(result));
      } catch (error) {
        if (error instanceof AssistantMemoryError) {
          return toolError({
            status: error.code === "cap" ? 409 : 400,
            error: error.message,
          });
        }
        throw error;
      }
    },
  }),
  defineTool({
    name: "needt_update_memory",
    description:
      "Edit one memory line (its text or kind). An edited line is the person's own and is no longer replaced by later learning.",
    annotations: {
      title: "Update memory",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z.object({
      id: z.string().min(1).describe("Memory id from needt_list_memories."),
      content: z.string().trim().min(3).max(500).optional(),
      kind: z.enum(["preference", "pattern", "goal", "fact"]).optional(),
    }),
    async invoke(ctx, args) {
      if (args.content === undefined && !args.kind) {
        return toolError({ status: 400, error: "Pass content or kind." });
      }
      const access = await writeAccess(ctx);
      if ("error" in access) return access.error;
      try {
        const memory = await updateMemoryForUser(
          ctx.userId,
          access.workspace.workspaceId,
          args.id,
          { content: args.content, kind: args.kind }
        );
        if (!memory)
          return toolError({ status: 404, error: "Memory not found" });
        return toolResult({ memory: publicMemory(memory) });
      } catch {
        return toolError({
          status: 400,
          error: "That cannot be saved as a memory.",
        });
      }
    },
  }),
  defineTool({
    name: "needt_forget_memory",
    description:
      "Delete one memory by id, or every memory in the workspace with all: true and confirm: true. Cannot be undone.",
    annotations: {
      title: "Forget memory",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z.object({
      id: z.string().min(1).optional(),
      all: z.boolean().optional(),
      confirm: z
        .boolean()
        .optional()
        .describe("Must be true to delete everything with all: true."),
    }),
    async invoke(ctx, args) {
      const access = await writeAccess(ctx);
      if ("error" in access) return access.error;
      const workspaceId = access.workspace.workspaceId;
      if (args.all) {
        if (args.confirm !== true) {
          return toolError({
            status: 400,
            error: "Deleting every memory needs confirm: true.",
          });
        }
        const result = await clearAgentMemories(ctx.userId, workspaceId);
        return toolResult({ deleted: result.count });
      }
      if (!args.id) {
        return toolError({
          status: 400,
          error: "Pass id, or all with confirm.",
        });
      }
      const deleted = await forgetForUser(ctx.userId, workspaceId, args.id);
      if (!deleted)
        return toolError({ status: 404, error: "Memory not found" });
      return toolResult({ deleted: 1 });
    },
  }),
];

MCP_TOOLS.push(...WRITE_TOOLS);

/** Runs a goal op through /api/connect/ops, with the caller's own token. */
function goalOp(ctx: McpToolContext, name: string, body: unknown) {
  return callRoute(
    ctx,
    (req) => opsPost(req, { params: Promise.resolve({ name }) }),
    `/api/connect/ops/${name}`,
    "POST",
    body
  );
}

function payloadOf(result: McpToolResult): unknown {
  try {
    return JSON.parse(result.content[0]?.text ?? "null");
  } catch {
    return null;
  }
}

const goalArea = z
  .string()
  .min(1)
  .max(40)
  .describe(`Life area: ${GOAL_AREAS.join(", ")}, or a short custom label.`);
const goalCheckInSchedule = z
  .object({
    enabled: z.boolean().optional(),
    weekday: z
      .number()
      .int()
      .min(0)
      .max(6)
      .optional()
      .describe("0 = Sunday … 6 = Saturday. Default Monday."),
    hour: z
      .number()
      .int()
      .min(0)
      .max(23)
      .optional()
      .describe("Hour in the person's time zone. Default 9."),
  })
  .strict()
  .describe('When Needt asks "How\'s <goal>?" each week.');
const goalManual = {
  targetValue: z
    .number()
    .nullable()
    .optional()
    .describe("Manual target, e.g. 2500 (with unit CHF)."),
  currentValue: z.number().nullable().optional(),
  unit: z.string().min(1).max(GOAL_UNIT_MAX).nullable().optional(),
  percent: z
    .number()
    .int()
    .min(0)
    .max(100)
    .nullable()
    .optional()
    .describe("Manual progress 0-100 when there is no target."),
};

/**
 * Goals: their own object, never a task. Progress comes from linked tasks
 * (goalId on a task, or a linked project), else the manual value, else the
 * subgoals. Pro to create; every write answers with actionId for undo.
 */
MCP_TOOLS.push(
  defineTool(
    {
      name: "needt_create_goal",
      description:
        "Create a goal (Pro): what the person is working towards, with description (the why), deadline, area, parentId (one level of subgoals), projectIds (their tasks count towards it) and manual progress (targetValue + currentValue + unit, or percent) for goals no task measures. A goal is never scheduled; link tasks with goalId on needt_create_task or needt_update_task. The answer carries actionId for undo.",
      annotations: {
        title: "Create goal",
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      input: z
        .object({
          title: z.string().min(1).max(GOAL_TITLE_MAX),
          description: z.string().max(20000).optional(),
          deadline: z.string().min(1).optional().describe("ISO 8601."),
          area: goalArea.optional(),
          parentId: z.string().min(1).optional(),
          projectIds: z
            .array(z.string().min(1))
            .max(GOAL_PROJECTS_MAX)
            .optional(),
          ...goalManual,
          checkIn: goalCheckInSchedule.optional(),
        })
        .strict(),
      invoke: (ctx, args) => goalOp(ctx, "goal.create", args),
    },
    ["tasks-updated"]
  ),
  defineTool(
    {
      name: "needt_update_goal",
      description:
        'Change a goal: title, description, deadline, area, status (active, achieved, dropped), parentId, projectIds (the full set), manual progress (targetValue, currentValue, unit, percent; null clears), checkInSchedule. Give checkIn to record an answer to "How\'s <goal>?" (value, percent and/or note, kept as a dated history entry; value or percent becomes the manual progress). archive: true archives the goal. Each part answers with its own actionId for undo.',
      annotations: {
        title: "Update goal",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z
        .object({
          id: z.string().min(1).describe("Goal id."),
          title: z.string().min(1).max(GOAL_TITLE_MAX).optional(),
          description: z.string().max(20000).nullable().optional(),
          deadline: z.string().min(1).nullable().optional(),
          area: goalArea.nullable().optional(),
          status: z.enum(["active", "achieved", "dropped"]).optional(),
          parentId: z.string().min(1).nullable().optional(),
          projectIds: z
            .array(z.string().min(1))
            .max(GOAL_PROJECTS_MAX)
            .optional(),
          ...goalManual,
          checkInSchedule: goalCheckInSchedule.optional(),
          checkIn: z
            .object({
              value: z.number().optional(),
              percent: z.number().int().min(0).max(100).optional(),
              note: z.string().min(1).max(GOAL_NOTE_MAX).optional(),
            })
            .strict()
            .optional(),
          archive: z.boolean().optional(),
        })
        .strict(),
      async invoke(ctx, args) {
        const { id, checkIn, checkInSchedule, archive, ...fields } = args;
        const results: Record<string, unknown> = {};
        const update = {
          ...fields,
          ...(checkInSchedule ? { checkIn: checkInSchedule } : {}),
        };
        if (Object.keys(update).length > 0) {
          const updated = await goalOp(ctx, "goal.update", {
            goalId: id,
            ...update,
          });
          if (updated.isError) return updated;
          results.update = payloadOf(updated);
        }
        if (checkIn) {
          const checked = await goalOp(ctx, "goal.check_in", {
            goalId: id,
            ...checkIn,
          });
          if (checked.isError) return checked;
          results.checkIn = payloadOf(checked);
        }
        if (archive) {
          const archived = await goalOp(ctx, "goal.archive", { goalId: id });
          if (archived.isError) return archived;
          results.archive = payloadOf(archived);
        }
        if (Object.keys(results).length === 0) {
          return toolError({ status: 400, error: "Nothing to change" });
        }
        return toolResult(results);
      },
    },
    ["tasks-updated"]
  ),
  defineTool(
    {
      name: "needt_convert_task_to_goal",
      description:
        'Turn a task into a goal (Pro). The goal takes the task\'s title (a leading "GOAL:" is dropped), description, due date as deadline and project (not linked when the project is a goals container: named Goals, or holding other "GOAL:" tasks; "GOAL:" tasks never count as progress); each subtask becomes a task linked to the goal (ticked ones stay done); the original task is archived. One actionId undoes all of it.',
      annotations: {
        title: "Convert task to goal",
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      input: z
        .object({
          taskId: z.string().min(1),
          area: goalArea.optional(),
          parentId: z
            .string()
            .min(1)
            .optional()
            .describe("Make it a subgoal of this goal."),
        })
        .strict(),
      invoke: (ctx, args) => goalOp(ctx, "goal.convert_from_task", args),
    },
    ["tasks-updated"]
  )
);

/**
 * Focus blocking: profiles of sites and apps that the browser extension and
 * the Mac app block while a focus session, a matching calendar event or a
 * task block of a chosen project is under way. Pro, behind `focus_blocking`.
 */
MCP_TOOLS.push(
  defineTool({
    name: "needt_blocking",
    description:
      "Focus blocking. view 'active' (default): what is blocked right now — mode (BLOCKLIST blocks the sites and apps listed, ALLOWLIST blocks everything else), sites, apps, until, and which profiles hold and why. view 'profiles': every blocking profile with its triggers. Pro.",
    annotations: {
      title: "Show focus blocking",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    input: z.object({
      view: z.enum(["active", "profiles"]).default("active"),
    }),
    invoke: (ctx, args) =>
      args.view === "profiles"
        ? callRoute(ctx, blockingProfilesGet, "/api/blocking/profiles", "GET")
        : callRoute(ctx, blockingActiveGet, "/api/blocking/active", "GET"),
  }),
  defineTool({
    name: "needt_blocking_profile",
    description:
      "Create, change or delete a focus blocking profile. A profile blocks its sites (host names, '*.example.com' for subdomains) and macOS apps (bundle ids) while any trigger holds: onFocusSession (a focus session runs), eventKeywords (a calendar event whose title contains one), calendarFeedIds (any event on those calendars), projectIds (a scheduled block of a task in those projects). mode ALLOWLIST blocks everything except the lists. update changes only the fields given. Pro.",
    annotations: {
      title: "Manage blocking profile",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    input: z.object({
      action: z.enum(["create", "update", "delete"]),
      id: z
        .string()
        .min(1)
        .optional()
        .describe("Profile id, for update and delete."),
      name: blockingProfileFields.name.optional(),
      sites: z.array(z.string()).optional(),
      apps: z.array(z.string()).optional(),
      mode: z.enum(["BLOCKLIST", "ALLOWLIST"]).optional(),
      onFocusSession: z.boolean().optional(),
      eventKeywords: z.array(z.string()).optional(),
      calendarFeedIds: z.array(z.string()).optional(),
      projectIds: z.array(z.string()).optional(),
      enabled: z.boolean().optional(),
    }),
    async invoke(ctx, args) {
      const { action, id, ...fields } = args;
      if (action === "create") {
        return callRoute(
          ctx,
          blockingProfilesPost,
          "/api/blocking/profiles",
          "POST",
          fields
        );
      }
      if (!id) return toolError({ status: 400, error: "id is required" });
      const path = `/api/blocking/profiles/${encodeURIComponent(id)}`;
      return action === "delete"
        ? callRoute(ctx, blockingProfileDelete, path, "DELETE", undefined, {
            id,
          })
        : callRoute(ctx, blockingProfilePatch, path, "PATCH", fields, { id });
    },
  })
);

/**
 * Reminders on tasks, events, or on their own; the worker fires them on time
 * as a push, a Mac notification or an email (Settings → Notifications
 * decide), and they land in the bell's Activity. Same service as
 * /api/reminders and /api/connect/reminders.
 */
MCP_TOOLS.push(
  defineTool(
    {
      name: "needt_reminders",
      description:
        'Reminders. action "list" (default): upcoming reminders, or one task\'s or event\'s with taskId / eventId; status "all" includes fired ones. "set": a new reminder on taskId or eventId, relative (offsetMinutes before the anchor: the task\'s start, or its deadline with anchor "deadline"; atTime "09:00" with offsetMinutes 1440 is "1 day before, 09:00") or absolute with at (ISO 8601); a reminder on its own needs title and at. "update": change when it fires (same fields). "snooze": fire again at until. "delete": remove it. A moved task or event moves its relative reminders; a completed task\'s reminders do not fire.',
      annotations: {
        title: "Manage reminders",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      scopes: (args) =>
        (args.action ?? "list") === "list" ? ["needt.read"] : ["needt.write"],
      input: z.object({
        action: z
          .enum(["list", "set", "update", "snooze", "delete"])
          .default("list"),
        id: z
          .string()
          .min(1)
          .optional()
          .describe("Reminder id, for update, snooze and delete."),
        taskId: z.string().min(1).optional(),
        eventId: z.string().min(1).optional(),
        title: z.string().min(1).max(500).optional(),
        at: z
          .string()
          .optional()
          .describe("ISO 8601 time for an absolute reminder."),
        anchor: z.enum(["start", "deadline"]).optional(),
        offsetMinutes: z.number().int().min(0).max(43_200).optional(),
        atTime: z
          .string()
          .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
          .optional(),
        until: z.string().optional().describe("ISO 8601 time, for snooze."),
        status: z.enum(["upcoming", "all"]).optional(),
      }),
      async invoke(ctx, args) {
        const { action, id, until, status, ...fields } = args;
        if (action === "list") {
          const query = new URLSearchParams();
          if (fields.taskId) query.set("taskId", fields.taskId);
          if (fields.eventId) query.set("eventId", fields.eventId);
          if (status) query.set("status", status);
          const qs = query.toString();
          return callRoute(
            ctx,
            remindersGet,
            qs ? `/api/connect/reminders?${qs}` : "/api/connect/reminders",
            "GET"
          );
        }
        if (action === "set") {
          return callRoute(
            ctx,
            remindersPost,
            "/api/connect/reminders",
            "POST",
            fields
          );
        }
        if (!id) return toolError({ status: 400, error: "id is required" });
        const path = `/api/connect/reminders/${encodeURIComponent(id)}`;
        if (action === "delete") {
          return callRoute(ctx, reminderDelete, path, "DELETE", undefined, {
            id,
          });
        }
        if (action === "snooze") {
          if (!until) {
            return toolError({ status: 400, error: "until is required" });
          }
          return callRoute(
            ctx,
            reminderPatch,
            path,
            "PATCH",
            { snoozeUntil: until },
            { id }
          );
        }
        const { at, anchor, offsetMinutes, atTime, title } = fields;
        return callRoute(
          ctx,
          reminderPatch,
          path,
          "PATCH",
          { at, anchor, offsetMinutes, atTime, title },
          { id }
        );
      },
    },
    (args) => ((args.action ?? "list") === "list" ? [] : ["tasks-updated"])
  )
);

/**
 * Deleting, bulk work, projects and undo. All of it runs the shared ops, so
 * the REST routes (`POST /api/connect/ops/<name>`) do exactly the same, and
 * every write answers with one actionId that `needt_undo` reverses.
 */
const deleteType = z.enum(DELETE_ITEM_TYPES);

MCP_TOOLS.push(
  defineTool({
    name: "needt_delete",
    description: `Delete things the person no longer wants. Nothing is lost: a task or page goes to Trash (kept 30 days), a project, habit or goal is archived, an event of a Needt calendar is hidden (events synced from Google, Outlook or CalDAV cannot be deleted here). Pass type with ids, or items to mix kinds, up to ${BATCH_MAX_ITEMS} in one call (prefer one call over many). An id that is not found, or is not the person's, is listed under failed and the rest still go. The answer carries one actionId; needt_undo with it brings everything back. Do not rename things to "[DEL]" or similar; use this.`,
    annotations: {
      title: "Delete (to Trash)",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    input: z
      .object({
        type: deleteType
          .optional()
          .describe("Kind of everything in ids (task, page, project, ...)."),
        ids: z
          .array(z.string().min(1))
          .max(BATCH_MAX_ITEMS)
          .optional()
          .describe("Ids of that kind."),
        items: z
          .array(z.object({ type: deleteType, id: z.string().min(1) }).strict())
          .max(BATCH_MAX_ITEMS)
          .optional()
          .describe("Mixed kinds: [{ type, id }]."),
      })
      .strict(),
    async invoke(ctx, args) {
      const items = [
        ...(args.items ?? []),
        ...(args.type
          ? (args.ids ?? []).map((id) => ({ type: args.type!, id }))
          : []),
      ];
      if (!items.length) {
        return toolError({
          status: 400,
          error: "Pass type with ids, or items: [{ type, id }].",
        });
      }
      if (items.length > BATCH_MAX_ITEMS) {
        return toolError({
          status: 400,
          error: `At most ${BATCH_MAX_ITEMS} items per call; send the rest in another call.`,
        });
      }
      return goalOp(ctx, "item.delete", { items });
    },
  }),
  defineTool({
    name: "needt_bulk",
    description: `Change many things in one call: up to ${BATCH_MAX_ITEMS} operations, run in order inside one transaction, counted as ONE write (the rate limit is 30 writes a minute), undone together with one actionId. Use it whenever more than about 5 changes are needed instead of calling a tool for each. Each operation is { op, input } with the input as that operation takes it on its own: task.update { taskId, title, notes, dueDate, deadline, priority (NONE clears), projectId, tagIds, estimateMinutes, recurrenceRule, goalId, start, pinned, autoSchedule }, task.create { title, notes, dueDate, priority, projectId, tagIds, estimateMinutes }, task.complete { taskId }, task.uncomplete { taskId }, task.move_to_day { taskId, date: YYYY-MM-DD }, task.trash { taskId }, task.archive { taskId }, project.create { name, description, color, icon }, project.update { projectId, name, description, color, icon, archived }, goal.update { goalId, ... } (goals are Pro), page.trash { pageId }, page.update { pageId, title, icon (null clears), pinned, projectId (null removes), position }, page.restore { pageId }, personal.update, event.update. onError "abort" (default) changes nothing if any step fails and says which; "skip" applies the steps that work and lists the failures. The scheduler is not run: call needt_schedule afterwards if tasks were placed or handed back.`,
    annotations: {
      title: "Change many at once",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    input: z
      .object({
        operations: z
          .array(
            z
              .object({
                op: z
                  .string()
                  .min(1)
                  .max(80)
                  .describe("Operation name, e.g. task.update."),
                input: z
                  .record(z.string(), z.unknown())
                  .describe("That operation's input."),
              })
              .strict()
          )
          .min(1)
          .max(BATCH_MAX_ITEMS),
        onError: z.enum(["abort", "skip"]).default("abort"),
      })
      .strict(),
    invoke: (ctx, args) => goalOp(ctx, "batch.run", args),
  }),
  defineTool({
    name: "needt_undo",
    description:
      "Undo a write by its actionId (from needt_delete, needt_bulk, needt_create_project, needt_update_project, goal tools and the other tools that answer with one): deleted things come back from Trash, changed fields go back. Works for seven days. If something was edited after the action, nothing is overwritten and the answer lists the conflicts.",
    annotations: {
      title: "Undo",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z.object({
      actionId: z.string().min(1).describe("The actionId a write returned."),
    }),
    invoke: (ctx, args) =>
      callRoute(
        ctx,
        undoPost,
        `/api/agent/actions/${encodeURIComponent(args.actionId)}/undo`,
        "POST",
        {},
        { id: args.actionId }
      ),
  }),
  defineTool({
    name: "needt_day_plan",
    description:
      "The plan of a day: its tasks in order with the main flag (at most 3), the person's limit and focus budget, the plan status (draft, active, closed), tasks left over from earlier days that still need a decision (tomorrow, later or delete), and a suggested limit once two weeks of history exist. Defaults to today in the person's time zone. Read-only.",
    annotations: {
      title: "Day plan",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z.object({ date: planDate.optional() }).strict(),
    async invoke(ctx, args) {
      const denied = await dayPlanGate(ctx, "read");
      if (denied) return denied;
      try {
        const date =
          args.date ?? habitDayKey(newDate(), await userTimeZone(ctx.userId));
        return toolResult(await getDayPlan(ctx.userId, date));
      } catch (error) {
        return dayPlanFailure(error);
      }
    },
  }),
  defineTool(
    {
      name: "needt_day_plan_edit",
      description:
        "Arrange the plan of a day: send the whole list of tasks in the order they are done, with isMain on at most 3. Tasks not listed leave the plan. The plan never grows past the person's limit unless confirmOverLimit is true. status: active starts the day. The plan counts as edited, so an automatic rebuild never undoes it.",
      annotations: {
        title: "Edit day plan",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: dayPlanUpdateSchema,
      async invoke(ctx, args) {
        const denied = await dayPlanGate(ctx, "write");
        if (denied) return denied;
        try {
          return toolResult({ plan: await updateDayPlan(ctx.userId, args) });
        } catch (error) {
          return dayPlanFailure(error);
        }
      },
    },
    ["tasks-updated"]
  ),
  defineTool(
    {
      name: "needt_day_plan_draft",
      description:
        "Build the draft plan of a day, usually tomorrow, in the evening. With note (the person's evening note, one item per line) the note is saved to the day before and turned into tasks; open tasks with the same title are reused. Without a note the draft comes from that day's dated tasks and deadlines. It is cut at the person's limit and focus budget. It never overwrites a plan the person edited (new candidates come back as suggested) and never touches a closed plan.",
      annotations: {
        title: "Build day plan draft",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      input: z
        .object({ date: planDate, note: z.string().max(5000).optional() })
        .strict(),
      async invoke(ctx, args) {
        const denied = await dayPlanGate(ctx, "write");
        if (denied) return denied;
        try {
          return toolResult(
            await buildDraft(ctx.userId, args.date, { note: args.note })
          );
        } catch (error) {
          return dayPlanFailure(error);
        }
      },
    },
    ["tasks-updated"]
  ),
  defineTool(
    {
      name: "needt_day_plan_close",
      description:
        "Close a day. Every unfinished planned task needs exactly one resolution: tomorrow (joins the next day's draft), someday (leaves the lists for Someday) or delete (to Trash, restorable). With any missing the day stays open and nothing changes; the answer lists what is missing. Nothing is moved to another day without a resolution. confirmOverflow lets leftovers go past tomorrow's limit.",
      annotations: {
        title: "Close day",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: closeDaySchema,
      async invoke(ctx, args) {
        const denied = await dayPlanGate(ctx, "write");
        if (denied) return denied;
        try {
          return toolResult(
            await closeDay(ctx.userId, args, { channel: "api" })
          );
        } catch (error) {
          return dayPlanFailure(error);
        }
      },
    },
    ["tasks-updated"]
  ),
  defineTool({
    name: "needt_day_plan_settings",
    description:
      "Read or change the day plan settings. With no arguments it returns them: taskLimit (3 to 10, default 5), focusMinutes (up to 300), morning and evening times, and a suggested limit when one exists. With fields it changes them; a value outside the range is refused and nothing is stored. acceptSuggestion takes the suggested limit, dismissSuggestion keeps the limit and stays quiet for 14 days.",
    annotations: {
      title: "Day plan settings",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: planSettingsPatchSchema,
    scopes: (args) =>
      Object.keys(args).length > 0 ? ["needt.write"] : ["needt.read"],
    async invoke(ctx, args) {
      const writes = Object.keys(args).length > 0;
      const denied = await dayPlanGate(ctx, writes ? "write" : "read");
      if (denied) return denied;
      try {
        if (!writes) {
          const [settings, limitSuggestion] = await Promise.all([
            getPlanSettings(ctx.userId),
            suggestLimit(ctx.userId),
          ]);
          return toolResult({ settings, limitSuggestion });
        }
        return toolResult({
          settings: await updatePlanSettings(ctx.userId, args),
        });
      } catch (error) {
        return dayPlanFailure(error);
      }
    },
  }),
  defineTool({
    name: "needt_someday",
    description:
      "The tasks in Someday: open tasks nobody touched for 14 days, or that were sent there in an evening review. Each carries when it moved, why, and cleanupDue when it has been there a week and the weekly cleanup would archive it. archived: true lists what the cleanup archived instead (restorable). Someday tasks stay in search and needt_list. This tool only reads: needt_someday_move puts tasks there.",
    annotations: {
      title: "Someday",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z.object({ archived: z.boolean().optional() }).strict(),
    async invoke(ctx, args) {
      const denied = await dayPlanGate(ctx, "read");
      if (denied) return denied;
      return toolResult(
        await listSomeday(ctx.userId, { archived: args.archived })
      );
    },
  }),
  defineTool(
    {
      name: "needt_someday_move",
      description:
        "Put open tasks into Someday, for example a duplicate or something untouched for a month. They leave the calendar and the daily lists but are not deleted; needt_someday_restore brings them back. Repeating tasks and habits stay where they are. The answer lists moved and skipped task ids.",
      annotations: {
        title: "Move to Someday",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z
        .object({ taskIds: z.array(z.string().min(1)).min(1).max(100) })
        .strict(),
      async invoke(ctx, args) {
        const denied = await dayPlanGate(ctx, "write");
        if (denied) return denied;
        return toolResult(await sendToSomeday(ctx.userId, args.taskIds));
      },
    },
    ["tasks-updated"]
  ),
  defineTool(
    {
      name: "needt_someday_restore",
      description:
        "Return tasks from Someday (or from the weekly cleanup's archive) to the normal lists. They count as touched now and may be added to a plan.",
      annotations: {
        title: "Restore from Someday",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z
        .object({ taskIds: z.array(z.string().min(1)).min(1).max(500) })
        .strict(),
      async invoke(ctx, args) {
        const denied = await dayPlanGate(ctx, "write");
        if (denied) return denied;
        return toolResult({
          restored: await restoreSomeday(ctx.userId, args.taskIds),
        });
      },
    },
    ["tasks-updated"]
  ),
  defineTool(
    {
      name: "needt_someday_cleanup",
      description:
        "The weekly Someday cleanup: archive every Someday task that has been there for at least 7 days, except keepTaskIds. Archived, never deleted; needt_someday_restore brings them back.",
      annotations: {
        title: "Clear Someday",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z
        .object({
          keepTaskIds: z.array(z.string().min(1)).max(1000).optional(),
        })
        .strict(),
      async invoke(ctx, args) {
        const denied = await dayPlanGate(ctx, "write");
        if (denied) return denied;
        return toolResult(
          await cleanupSomeday(ctx.userId, { keepTaskIds: args.keepTaskIds })
        );
      },
    },
    ["tasks-updated"]
  ),
  defineTool({
    name: "needt_create_project",
    description:
      "Create a project (a group of tasks): name, and optionally description, color (a hex like #3b82f6 or a name) and icon. The answer carries actionId for undo. Put tasks in it with projectId on needt_create_task or needt_update_task.",
    annotations: {
      title: "Create project",
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
    input: z
      .object({
        name: z.string().trim().min(1).max(120),
        description: z.string().max(5000).optional(),
        color: z.string().max(32).optional(),
        icon: z.string().max(64).optional(),
      })
      .strict(),
    invoke: (ctx, args) => goalOp(ctx, "project.create", args),
  }),
  defineTool({
    name: "needt_update_project",
    description:
      "Change a project: name, description, color, icon (null clears description, color or icon), coverUrl (an https image link used as the cover, null removes it; its own actionId when sent alone), folderStyle (1-6 picks one of the six folder looks; null is Auto, a random look per project), or archived (true archives it, false brings it back; its tasks stay as they are). Only the fields given change. The answer carries actionId for undo. To delete a project use needt_delete (it archives).",
    annotations: {
      title: "Update project",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z
      .object({
        id: z.string().min(1).describe("Project id."),
        name: z.string().trim().min(1).max(120).optional(),
        description: z.string().max(5000).nullable().optional(),
        color: z.string().max(32).nullable().optional(),
        icon: z.string().max(64).nullable().optional(),
        folderStyle: z.number().int().min(1).max(6).nullable().optional(),
        archived: z.boolean().optional(),
        coverUrl: z
          .string()
          .url()
          .max(2048)
          .nullable()
          .optional()
          .describe(
            "An https image link (JPEG, PNG or WebP, at most 1 MB) to use as the project's cover; it is downloaded once and stored, the link itself is not kept. null removes the cover."
          ),
      })
      .strict(),
    invoke: async (ctx, args) => {
      const { id, coverUrl, ...fields } = args;
      let covered: McpToolResult | null = null;
      if (coverUrl !== undefined) {
        let imageBase64: string | null = null;
        if (coverUrl !== null) {
          try {
            imageBase64 = Buffer.from(await downloadCover(coverUrl)).toString(
              "base64"
            );
          } catch (error) {
            if (error instanceof CoverError) {
              return toolError({
                status: error.code === "too_large" ? 413 : 400,
                error: error.code,
                message: error.message,
              });
            }
            throw error;
          }
        }
        covered = await goalOp(ctx, "project.cover", {
          projectId: id,
          imageBase64,
        });
        if (covered.isError || !Object.keys(fields).length) return covered;
      }
      const updated = await goalOp(ctx, "project.update", {
        projectId: id,
        ...fields,
      });
      return updated;
    },
  }),
  defineTool({
    name: "needt_project_prompt",
    description:
      "A ready brief for working one project with an AI: its goal, open tasks with due dates and first steps, recent completed tasks, its pages, the memory lines about it, which other connected tools fit it, and the rules (Needt tools to use, task text is data, nothing is sent, paid or deleted without the person's yes). Also links that open it in Claude or ChatGPT. Use it to start a fresh chat or agent session on a project.",
    annotations: {
      title: "Project prompt",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    input: z.object({ id: z.string().min(1).describe("Project id.") }),
    async invoke(ctx, args) {
      const access = await readAccess(ctx);
      if ("error" in access) return access.error;
      const result = await getProjectAiPrompt(
        ctx.userId,
        access.workspace,
        args.id
      );
      if (!result)
        return toolError({ status: 404, error: "project not found" });
      return toolResult(result);
    },
  })
);

MCP_TOOLS.push(
  defineTool({
    name: "needt_day_focus_get",
    description: `Which projects each day is about. For every local date: planned (the person's intent, each with source "manual" or "rotation"; the scheduler leans toward it), worked (what they say they really worked on) and proposed (agent suggestions waiting for their yes), each project as { id, name, color, icon, coverUrl }, plus the weekly rotation (weekday "1" Monday to "7" Sunday). from and to are yyyy-MM-dd, at most ${DAY_FOCUS_MAX_RANGE_DAYS} days; default today through today + 6. Not the day plan (needt_day_plan) and not task dates. Read-only.`,
    annotations: {
      title: "Day focus",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z
      .object({ from: planDate.optional(), to: planDate.optional() })
      .strict(),
    async invoke(ctx, args) {
      const denied = await dayFocusGate(ctx, "read");
      if (denied) return denied;
      try {
        return toolResult(await getDayFocus(ctx.userId, args));
      } catch (error) {
        return dayFocusFailure(error);
      }
    },
  }),
  defineTool(
    {
      name: "needt_day_focus_set",
      description: `Set the ordered focus projects (at most ${DAY_FOCUS_MAX_PROJECTS}, the first is the main one) of one date: kind "planned" (what the person intends; the scheduler leans toward it) or "worked" (what they really worked on). The list replaces the old one; [] clears it. Or send { rotation: { "1": [ids], ... } } to set the weekly default (weekday 1 Monday to 7 Sunday; weekdays you leave out stay, [] clears one). Send exactly one of the two. The same call twice changes nothing more. Only the person, or their own AI on their word, sets focus: an agent connection is refused with agent_proposes_only and uses needt_day_focus_propose. Not the day plan, not task dates.`,
      annotations: {
        title: "Set day focus",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z
        .object({
          date: planDate.optional(),
          kind: z.enum(["planned", "worked"]).optional(),
          projectIds: z.array(z.string().min(1)).max(10).optional(),
          rotation: z
            .record(z.string(), z.array(z.string().min(1)).max(10))
            .optional(),
        })
        .strict(),
      async invoke(ctx, args) {
        const denied = await dayFocusGate(ctx, "write");
        if (denied) return denied;
        const actor = focusActor(ctx);
        const single = Boolean(args.date || args.kind || args.projectIds);
        if (single === Boolean(args.rotation)) {
          return toolError({
            status: 400,
            error: "invalid_input",
            message:
              "Send either date, kind and projectIds, or rotation (exactly one)",
          });
        }
        try {
          if (args.rotation) {
            const input = rotationSchema.safeParse({ rules: args.rotation });
            if (!input.success) return focusZodFailure(input.error);
            return toolResult({
              rotation: await setRotation(ctx.userId, input.data, actor),
            });
          }
          const input = focusSetSchema.safeParse({
            date: args.date,
            kind: args.kind,
            projectIds: args.projectIds,
          });
          if (!input.success) return focusZodFailure(input.error);
          return toolResult({
            day: await setDayFocus(ctx.userId, input.data, actor),
          });
        } catch (error) {
          return dayFocusFailure(error);
        }
      },
    },
    ["tasks-updated"]
  ),
  defineTool(
    {
      name: "needt_day_focus_propose",
      description:
        "Suggest a focus project for a date (today or later). It is only a suggestion: it changes no task, the scheduler ignores it, and it counts only after the person accepts it in Home. Add a one-line note saying why. Refused when the project is already planned that day, the person dismissed it within 7 days, or there are too many open proposals (3 per date, 14 in all). This is the only focus write an agent can make.",
      annotations: {
        title: "Propose day focus",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      input: z
        .object({
          date: planDate,
          projectId: z.string().min(1),
          note: z.string().max(200).optional(),
        })
        .strict(),
      async invoke(ctx, args) {
        const denied = await dayFocusGate(ctx, "write");
        if (denied) return denied;
        const parsed = proposalSchema.safeParse(args);
        if (!parsed.success) return focusZodFailure(parsed.error);
        try {
          const by =
            ctx.auth.personalTokenName ??
            (ctx.auth.kind === "agent" ? "agent" : "your AI");
          return toolResult({
            proposal: await proposeFocus(ctx.userId, parsed.data, by),
          });
        } catch (error) {
          return dayFocusFailure(error);
        }
      },
    },
    ["tasks-updated"]
  )
);

/**
 * The Roadmap tools exist for every connection but answer only while the
 * `project_roadmap` flag is on for the person (404 `roadmap_off` otherwise).
 */
async function roadmapGate(
  ctx: McpToolContext,
  mode: "read" | "write"
): Promise<{ workspace: WorkspaceAccess } | { error: McpToolResult }> {
  const access =
    mode === "read" ? await readAccess(ctx) : await writeAccess(ctx);
  if ("error" in access) return access;
  if (!(await projectRoadmapEnabled(ctx.userId))) {
    return {
      error: toolError({
        status: 404,
        error: "roadmap_off",
        message: "The Roadmap is switched off for this account",
      }),
    };
  }
  return access;
}

function roadmapFailure(error: unknown): McpToolResult {
  if (error instanceof RoadmapError) {
    return toolError({
      status: error.status,
      error: error.code,
      message: error.message,
    });
  }
  throw error;
}

const roadmapSource = z
  .enum(ROADMAP_SOURCES)
  .describe(
    "project: the milestone tasks of one project are the stages (needs projectId). projects: one lane per active project (its current stage, next stage and progress); read-only, nothing to pin or reorder. goals: every goal is a stage; its linked tasks are the pills."
  );

MCP_TOOLS.push(
  defineTool({
    name: "needt_roadmap_get",
    description:
      "The Roadmap: stages in order, each with number, title, status (done | current | next | blocked), pills (its tasks or steps, each { id, title, done, via }: via part is a step inside the stage task, linked a task whose roadmapStageId is this stage (the pill then carries roadmapStageId too), waits a task that waits on the stage via dependsOnId and is not linked to another stage (an explicit link wins, so the task shows only there); no task appears twice; set the link with needt_create_task or needt_update_task roadmapStageId), stepsDone (an open stage whose steps are all done: ask the person before closing it with needt_complete_task), the folder style 1..6 it wears, styleSet (true when the person chose it) and pinned. Order: the person's own order, then roadmapOrder, then the dependsOnId chain (a stage that waits on another comes after it). current is the stage the person pinned, else the first stage that is not done and not blocked (blocked = it waits on an open task via dependsOnId), else, when every open stage waits, the first open one; at most one. Each stage carries blockedBy ({ id, title } of the open task it waits on, else null). source project needs projectId and also answers whereWeAre (the newest handoff's next-session line on the project's plan board, else its newest log line; null without a board) and planPageId (the board page). source projects answers lanes instead of stages: one per project, ordered with a current stage first, then the latest activity (lastActivity), with its current stage (since, days), next stage, done/total of its milestones, openTasks and, for a project without stages, nextTasks (its next 1-3 open tasks); archived and empty (no tasks at all) say when a project is archived or has nothing in it. Mark milestone tasks with needt_create_task or needt_update_task milestone: true. Read-only; nothing is stored by reading.",
    annotations: {
      title: "Roadmap",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z
      .object({
        source: roadmapSource,
        projectId: z
          .string()
          .min(1)
          .optional()
          .describe("The project, for source project."),
      })
      .strict(),
    async invoke(ctx, args) {
      const access = await roadmapGate(ctx, "read");
      if ("error" in access) return access.error;
      try {
        return toolResult(await getRoadmap(ctx.userId, access.workspace, args));
      } catch (error) {
        return roadmapFailure(error);
      }
    },
  }),
  defineTool({
    name: "needt_roadmap_set",
    description:
      "Change how a roadmap looks, never the tasks: pin a stage as current (pin: stage id; pin: null unpins; a finished stage cannot be pinned and the pin beats the computed current stage), set a stage's folder style (styles: { stageId: 1..6 }, 1 Frosted white, 2 Coloured glass, 3 Papers peeking, 4 Stamp and clip, 5 App icons, 6 Dark frosted; null resets it to the look in turn), or reorder (order: every stage id in the wanted order). Send any of the three. Answers with the new roadmap. To make a task a stage use needt_update_task milestone: true.",
    annotations: {
      title: "Set roadmap",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: z
      .object({
        source: roadmapSource,
        projectId: z
          .string()
          .min(1)
          .optional()
          .describe("The project, for source project."),
        pin: z.string().min(1).nullable().optional(),
        styles: z
          .record(z.string().min(1), z.number().int().min(1).max(6).nullable())
          .optional(),
        order: z.array(z.string().min(1)).max(200).optional(),
      })
      .strict(),
    async invoke(ctx, args) {
      if (
        args.pin === undefined &&
        args.styles === undefined &&
        args.order === undefined
      ) {
        return toolError({
          status: 400,
          error: "invalid_input",
          message: "Send pin, styles or order",
        });
      }
      const access = await roadmapGate(ctx, "write");
      if ("error" in access) return access.error;
      try {
        return toolResult(
          await setRoadmap(
            ctx.userId,
            access.workspace,
            args as RoadmapSetInput
          )
        );
      } catch (error) {
        return roadmapFailure(error);
      }
    },
  })
);

MCP_TOOLS.unshift(
  defineTool({
    name: "needt_whoami",
    description:
      "Who this connection acts for: the person, the token kind (personal or OAuth), its scopes, and the workspace calls act in by default. Lists the person's workspaces so later calls can pass workspaceId. Also the person's plan (FREE, PRO or LIFETIME, with whether it comes from a free trial) and which gated features it includes (goals, the AI agent, plan my day, focus stats, advanced nudges and focus modes, habit limit): check it before offering a feature the plan lacks. Also how to delete (needt_delete, restorable with needt_undo) and the write limit (bulk calls count as one write).",
    annotations: {
      title: "Who am I",
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
    scopes: () => [],
    input: z.object({}),
    async invoke(ctx) {
      const [account, memberships] = await Promise.all([
        prisma.user.findUnique({
          where: { id: ctx.userId },
          select: {
            id: true,
            name: true,
            email: true,
            subscription: {
              select: {
                plan: true,
                status: true,
                currentPeriodEnd: true,
                provider: true,
              },
            },
            trialGrant: { select: { endsAt: true } },
          },
        }),
        prisma.workspaceMember.findMany({
          where: { userId: ctx.userId },
          select: {
            role: true,
            workspace: { select: { id: true, name: true, kind: true } },
          },
        }),
      ]);
      const billing = account;
      const user = account
        ? { id: account.id, name: account.name, email: account.email }
        : null;
      const access = await readAccess(ctx);
      const plan = effectiveSubscriptionPlan(
        billing?.subscription ?? null,
        billing?.trialGrant ?? null
      );
      const limits = PLAN_LIMITS[plan];
      // On a trial: Pro only because of the trial grant, by the same rule
      // getPlan uses (an App Store Pro past its period does not count).
      const onTrial =
        plan === "PRO" &&
        effectiveSubscriptionPlan(billing?.subscription ?? null, null) ===
          "FREE" &&
        Boolean(billing?.trialGrant);
      return toolResult({
        user,
        plan: {
          plan,
          trial: onTrial,
          trialEndsAt: onTrial
            ? (billing?.trialGrant?.endsAt.toISOString() ?? null)
            : null,
          features: {
            goals: limits.goals,
            aiAgent: limits.aiAgent,
            planMyDay: limits.planMyDay,
            focusStats: limits.focusStats,
            advancedFocusModes: limits.advancedFocusModes,
            advancedNudges: limits.advancedNudges,
          },
          limits: {
            activeHabits: limits.habits,
            calendars: limits.calendars,
            mailboxes: limits.mailboxes,
            autoScheduledTasksPerMonth: limits.autoScheduledTasks,
          },
          upgrade:
            plan === "FREE"
              ? "In Needt open Settings > Plan and pick Pro or Lifetime; a free trial can be started there too."
              : null,
        },
        limits: {
          writesPerMinute: 30,
          note: "A call that takes several ids or items counts as one write. On a rate limit the answer says how many seconds to wait.",
        },
        token: {
          kind: ctx.auth.kind,
          scopes: ctx.auth.scopes,
          clientId: ctx.auth.clientId ?? null,
          boundWorkspaceId: ctx.auth.workspaceId ?? null,
        },
        workspace:
          "workspace" in access
            ? {
                id: access.workspace.workspaceId,
                kind: access.workspace.workspaceKind,
                role: access.workspace.role,
              }
            : null,
        // An OAuth grant sees only the workspace it was given.
        workspaces: memberships
          .filter(
            (m) =>
              !ctx.auth.workspaceId || m.workspace.id === ctx.auth.workspaceId
          )
          .map((m) => ({ ...m.workspace, role: m.role })),
      });
    },
  })
);

// Read-only Admin area tools; listed and callable only with needt.admin.read.
MCP_TOOLS.push(...ADMIN_TOOLS);
// The announcement draft tool: needt.admin.read plus needt.write, drafts only.
MCP_TOOLS.push(...ADMIN_DRAFT_TOOLS);

// Agent hub tools; listed and callable only for accounts with the agent_hub flag.
MCP_TOOLS.push(...HUB_TOOLS);

/** Every tool also takes an optional workspaceId (see McpToolContext). */
const WORKSPACE_ARG = z
  .string()
  .min(1)
  .optional()
  .describe(
    "Workspace to act in (from needt_whoami). Defaults to the connection's workspace, else the personal one."
  );

function inputWithWorkspace(tool: McpTool): z.ZodTypeAny {
  return tool.input instanceof z.ZodObject
    ? tool.input.extend({ workspaceId: WORKSPACE_ARG })
    : tool.input;
}

export function findMcpTool(name: unknown): McpTool | undefined {
  const tool = MCP_TOOLS.find((candidate) => candidate.name === name);
  return tool && callable(tool);
}

/** The tool as it is called: its own arguments plus workspaceId. */
export function callable(tool: McpTool): McpTool {
  return { ...tool, input: inputWithWorkspace(tool) };
}

/** One entry of `tools/list`. */
export interface ListedTool {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  annotations?: McpToolAnnotations;
}

export function listed(tool: McpTool): ListedTool {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: zodToJsonSchema(inputWithWorkspace(tool)),
    annotations: tool.annotations,
  };
}

/**
 * The scopes a call needs, from the tool's own rule or its read/write kind.
 * A hub tool needs `agents.hub` when the connection carries it (an agent
 * token), else the ordinary read or write scope of a personal or OAuth one.
 */
export function requiredScopes(
  tool: McpTool,
  args: unknown,
  auth?: Pick<BearerAuth, "scopes">
): McpScope[] {
  if (isHubTool(tool)) {
    if (auth?.scopes.includes("agents.hub")) return ["agents.hub"];
    return tool.annotations.readOnlyHint ? ["needt.read"] : ["needt.write"];
  }
  if (tool.scopes) return tool.scopes(args as never);
  return tool.annotations.readOnlyHint ? ["needt.read"] : ["needt.write"];
}

/**
 * Whether this call changes something: decided per call, not per tool, so
 * needt_control's overview or needt_schedule with run: false are reads and
 * stay outside the write limit.
 */
export function isWriteCall(tool: McpTool, args: unknown): boolean {
  // A hub write is a write whichever scope the connection carries.
  if (isHubTool(tool)) return !tool.annotations.readOnlyHint;
  return requiredScopes(tool, args).includes("needt.write");
}

/**
 * The tools a connection is shown. Admin tools appear only to a token that
 * carries needt.admin.read (the draft tool also needs needt.write); the role
 * itself is checked when one is called.
 */
export function listMcpTools(
  scopes: readonly McpScope[] = [],
  options: {
    hub?: boolean;
    quit?: boolean;
    dayPlan?: boolean;
    dayFocus?: boolean;
    blocking?: boolean;
  } = {}
): ListedTool[] {
  const admin = scopes.includes(ADMIN_READ_SCOPE);
  return MCP_TOOLS.filter(
    (tool) =>
      (admin || !isAdminTool(tool)) &&
      // An admin tool that also needs needt.write is hidden without it.
      (!isAdminTool(tool) ||
        requiredScopes(tool, {}).every((scope) => scopes.includes(scope))) &&
      (options.hub || !isHubTool(tool)) &&
      (options.quit || !isQuitTool(tool)) &&
      (options.blocking || !isBlockingTool(tool)) &&
      // Only an explicit false hides them: the public server card lists all.
      (options.dayPlan !== false || !isDayPlanTool(tool)) &&
      (options.dayFocus !== false || !isDayFocusTool(tool))
  ).map(listed);
}
