import {
  getPlanSettings,
  updatePlanSettings,
} from "@/services/day-plan/settings";
import { userTimeZone } from "@/services/day-plan/settings";
import { justTheDay } from "@/services/tasks/new-task-day";
import { updateTaskFields } from "@/services/tasks/task-update";
import { WorkspaceRole } from "@prisma/client";

import { recordActivation } from "@/lib/activation-events";
import { ensurePersonalWorkspaceRow } from "@/lib/auth/personal-workspace";
import {
  WorkspaceAuthorizationError,
  resolveWorkspaceAccess,
} from "@/lib/auth/workspace-auth";
import { habitDayKey } from "@/lib/habit-completion-date";
import { iconOnCreate } from "@/lib/needt3/task-brand";
import { prisma } from "@/lib/prisma";
import { publishRealtimeEventSafe } from "@/lib/realtime/publish";
import { openTaskWhere } from "@/lib/tasks/open-task";

import { TaskStatus } from "@/types/task";

import { isBotTask } from "./render";
import type {
  ChannelControl,
  OutgoingMessage,
  PlanAction,
  SettingCommand,
} from "./types";

/*
 * The bot's commands beyond the day plan: the open-task list (/tasks), one-line
 * capture (/add) and the settings message (/settings). Every write goes through
 * the same services the app uses. Strings follow docs/channels/VOICE.md.
 */

/** Rows a task list shows before it says how many more there are. */
export const LIST_MAX = 8;
const TITLE_MAX = 500;
/** A title in a list is cut here, so 8 rows stay far under Telegram's cap. */
const LIST_TITLE_MAX = 120;
const POOL_MAX = 200;

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const message = (
  kind: OutgoingMessage["kind"],
  text: string,
  extra: Partial<OutgoingMessage> = {}
): OutgoingMessage => ({ kind, text, actions: [], ...extra });

export const GONE_TEXT = "That task is already done or gone.";
export const NO_EDIT_TEXT = "You can't edit that task any more.";
export const LATER_TEXT =
  "Moved to Later. It's off today and waits in Someday.";

/* ---------- /tasks ---------- */

interface OpenTask {
  id: string;
  title: string;
  dueDate: Date | null;
  scheduledStart: Date | null;
  createdAt: Date;
}

/** The person's open tasks, soonest first: due date, then schedule, then age. */
async function openTasks(userId: string): Promise<OpenTask[]> {
  const rows = (await prisma.task.findMany({
    where: {
      userId,
      ...openTaskWhere(),
      status: { not: TaskStatus.COMPLETED },
      trashedAt: null,
      somedayAt: null,
    },
    select: {
      id: true,
      title: true,
      dueDate: true,
      scheduledStart: true,
      createdAt: true,
    },
    // Postgres sorts nulls last on asc, so the pool is the soonest tasks.
    orderBy: [
      { dueDate: "asc" },
      { scheduledStart: "asc" },
      { createdAt: "asc" },
    ],
    take: POOL_MAX,
  })) as OpenTask[];
  const own = rows.filter((row) => !isBotTask(row.title));
  const time = (value: Date | null) =>
    value ? new Date(value).getTime() : Number.POSITIVE_INFINITY;
  return own.sort(
    (a, b) =>
      time(a.dueDate) - time(b.dueDate) ||
      time(a.scheduledStart) - time(b.scheduledStart) ||
      time(a.createdAt) - time(b.createdAt)
  );
}

function dueLabel(due: Date | null, todayKey: string, timeZone: string) {
  if (!due) return "";
  const key = habitDayKey(new Date(due), timeZone);
  if (key < todayKey) return " · overdue";
  if (key === todayKey) return " · today";
  const [, month, day] = key.split("-");
  return ` · ${Number(day)} ${MONTHS[Number(month) - 1]}`;
}

/** The overdue line, or null when nothing is past its date. */
export function overdueText(count: number): string | null {
  if (count === 0) return null;
  return count === 1
    ? "1 task is past its date.\nDo it today, or tap Later to clear it off."
    : `${count} tasks are past their date.\nDo them today, or tap Later to clear them off.`;
}

/**
 * The next open tasks with Done/Later on each. `lead` replaces the header
 * after a press ("Done." / the Later line).
 */
export async function renderTaskList(
  userId: string,
  now: Date,
  kind: "reply" | "update",
  lead?: string
): Promise<OutgoingMessage> {
  const timeZone = await userTimeZone(userId);
  const todayKey = habitDayKey(now, timeZone);
  const tasks = await openTasks(userId);
  if (tasks.length === 0) {
    return message(
      kind,
      [lead, "Nothing open. Send me a task, or /add one."]
        .filter(Boolean)
        .join("\n")
    );
  }
  const overdue = tasks.filter(
    (task) =>
      task.dueDate && habitDayKey(new Date(task.dueDate), timeZone) < todayKey
  ).length;
  const shown = tasks.slice(0, LIST_MAX);
  const lines: string[] = [lead ?? "Next up"];
  const warning = lead ? null : overdueText(overdue);
  if (warning) lines.push(warning);
  lines.push("");
  const actions: PlanAction[] = [];
  shown.forEach((task, index) => {
    const title =
      task.title.length > LIST_TITLE_MAX
        ? `${task.title.slice(0, LIST_TITLE_MAX - 1).trimEnd()}…`
        : task.title;
    lines.push(
      `${index + 1}. ${title}${dueLabel(task.dueDate, todayKey, timeZone)}`
    );
    for (const action of ["done", "later"] as const) {
      actions.push({
        taskId: task.id,
        action,
        title: task.title,
        scope: "task",
      });
    }
  });
  if (tasks.length > LIST_MAX) {
    lines.push(`and ${tasks.length - LIST_MAX} more in Needt`);
  }
  return message(kind, lines.join("\n"), { actions });
}

/**
 * Done or Later on a task from the list, outside any day plan. Done is the
 * app's full completion; Later is Someday and takes the task out of every
 * open plan, as the plan's own Later does.
 */
export async function handleTaskAction(
  userId: string,
  action: "done" | "later",
  taskId: string,
  now: Date
): Promise<OutgoingMessage> {
  const task = await prisma.task.findFirst({
    where: { id: taskId, userId },
    select: {
      id: true,
      kind: true,
      status: true,
      trashedAt: true,
      somedayAt: true,
      isRecurring: true,
      workspaceId: true,
    },
  });
  if (
    !task ||
    task.trashedAt ||
    task.kind === "IDEA" ||
    task.status === TaskStatus.COMPLETED
  ) {
    return message("reply", GONE_TEXT);
  }
  if (action === "done") {
    let workspace;
    try {
      workspace = await resolveWorkspaceAccess({
        userId,
        requestedWorkspaceId: task.workspaceId ?? undefined,
        requiredRole: WorkspaceRole.EDITOR,
      });
    } catch (error) {
      if (error instanceof WorkspaceAuthorizationError) {
        return message("reply", NO_EDIT_TEXT);
      }
      throw error;
    }
    const result = await updateTaskFields({
      userId,
      workspace,
      taskId,
      patch: { status: TaskStatus.COMPLETED },
    });
    if (!result.ok) return message("reply", GONE_TEXT);
    if (task.isRecurring || result.recurringAlreadyDone) {
      // The series stays open for its next date; today's plan rows of this
      // occurrence are done, so /today stops offering them.
      await prisma.dayPlanItem.updateMany({
        where: {
          taskId,
          resolution: null,
          plan: { userId, status: { not: "closed" } },
        },
        data: { resolution: "done" },
      });
    }
    await prisma.task.updateMany({
      where: { id: taskId, userId },
      data: { lastTouchedAt: now },
    });
    await publishRealtimeEventSafe(userId, "tasks-updated");
    const list = await renderTaskList(
      userId,
      now,
      "update",
      result.recurringAlreadyDone ? "Already done today." : "Done."
    );
    return { ...list, celebrate: true };
  }
  await prisma.task.updateMany({
    where: { id: taskId, userId, somedayAt: null },
    data: { somedayAt: now, somedayReason: "button", lastTouchedAt: now },
  });
  await prisma.dayPlanItem.deleteMany({
    where: {
      taskId,
      resolution: null,
      plan: { userId, status: { not: "closed" } },
    },
  });
  if (task.somedayAt === null) {
    recordActivation("task_to_someday", userId, { reason: "button" });
  }
  await publishRealtimeEventSafe(userId, "tasks-updated");
  return renderTaskList(userId, now, "update", LATER_TEXT);
}

/* ---------- /add ---------- */

export const ADD_EMPTY_TEXT =
  "What should I add? Send /add and the task, like /add Call the landlord.";

/** Creates one task in the person's own space, the way plan replies do. */
export async function addTask(
  userId: string,
  rawTitle: string,
  now: Date
): Promise<{ message: OutgoingMessage; created: boolean }> {
  const title = rawTitle.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
  if (!title)
    return { message: message("reply", ADD_EMPTY_TEXT), created: false };
  const workspaceId = (await ensurePersonalWorkspaceRow(userId)).id;
  const dayOnly = await justTheDay({ userId });
  await prisma.task.create({
    data: {
      ...dayOnly,
      title,
      // //todo the Telegram card for a task shows no icon yet; the stored brand is what it will read.
      icon: iconOnCreate(title),
      status: "todo",
      userId,
      assigneeId: userId,
      workspaceId,
      lastTouchedAt: now,
      activities: {
        create: { workspaceId, actorId: userId, action: "CREATED" },
      },
    },
    select: { id: true },
  });
  await publishRealtimeEventSafe(userId, "tasks-updated");
  const shown = /[.!?…]$/.test(title) ? title : `${title}.`;
  return {
    message: message(
      "reply",
      `Added: ${shown}\nIt's in your tasks; I'll fit it into a day.`
    ),
    created: true,
  };
}

/* ---------- /settings ---------- */

/** The morning times offered as buttons. Any time is still settable in the app. */
export const MORNING_TIMES = [
  "06:00",
  "07:00",
  "07:30",
  "08:00",
  "08:30",
  "09:00",
  "10:00",
];

export const PAUSED_TEXT =
  "Paused. No morning plan or evening review until you resume.";
export const UNLINKED_DONE_TEXT =
  "Unlinked. I won't message you here any more.";

const control = (label: string, setting: SettingCommand): ChannelControl => ({
  label,
  setting,
});

/** The settings message: the two daily messages and the four controls. */
export async function renderSettings(
  userId: string,
  kind: "reply" | "update",
  lead?: string
): Promise<OutgoingMessage> {
  const settings = await getPlanSettings(userId);
  const paused = !settings.morningOn && !settings.eveningOn;
  const lines: string[] = [];
  if (lead) lines.push(lead, "");
  lines.push(
    `Morning plan: ${settings.morningOn ? settings.morningTime : "off"}`,
    `Evening review: ${settings.eveningOn ? `on (${settings.eveningTime})` : "off"}`
  );
  return message(kind, lines.join("\n"), {
    controls: [
      [
        control("Morning time", { op: "morning-menu" }),
        control(settings.eveningOn ? "Evening: off" : "Evening: on", {
          op: "evening",
          on: !settings.eveningOn,
        }),
      ],
      [
        control(paused ? "Resume" : "Pause", { op: "pause", on: !paused }),
        control("Unlink", { op: "unlink-ask" }),
      ],
    ],
  });
}

function morningMenu(current: string): OutgoingMessage {
  const buttons = MORNING_TIMES.map((time) =>
    control(time === current ? `· ${time} ·` : time, { op: "morning", time })
  );
  const rows: ChannelControl[][] = [];
  for (let i = 0; i < buttons.length; i += 4)
    rows.push(buttons.slice(i, i + 4));
  rows.push([control("Back", { op: "menu" })]);
  return message("update", "When should the morning plan come?", {
    controls: rows,
  });
}

/**
 * Applies one settings press. The changes write the same plan settings the
 * app's Settings screen writes (`updatePlanSettings`). `unlink` is returned to
 * the caller, which owns the link rows.
 */
export async function handleSetting(
  userId: string,
  setting: SettingCommand,
  now: Date
): Promise<OutgoingMessage | "unlink"> {
  switch (setting.op) {
    case "menu":
      return renderSettings(userId, "update");
    case "morning-menu":
      return morningMenu((await getPlanSettings(userId)).morningTime);
    case "morning":
      await updatePlanSettings(
        userId,
        { morningTime: setting.time, morningOn: true },
        now
      );
      return renderSettings(
        userId,
        "update",
        `Your plan comes at ${setting.time} now.`
      );
    case "evening":
      await updatePlanSettings(userId, { eveningOn: setting.on }, now);
      return renderSettings(
        userId,
        "update",
        setting.on ? "Evening review is on." : "Evening review is off."
      );
    case "pause":
      await updatePlanSettings(
        userId,
        { morningOn: !setting.on, eveningOn: !setting.on },
        now
      );
      return renderSettings(
        userId,
        "update",
        setting.on
          ? PAUSED_TEXT
          : "Resumed. Your plan comes in the morning again."
      );
    case "unlink-ask":
      return message(
        "update",
        "Unlink this chat? I'll stop messaging you here.",
        {
          controls: [
            [
              control("Unlink", { op: "unlink" }),
              control("Cancel", { op: "menu" }),
            ],
          ],
        }
      );
    case "unlink":
      return "unlink";
  }
}

/** The line after linking: whose Needt, and when the plan comes. */
export async function linkedText(userId: string): Promise<string> {
  const [user, settings] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
    getPlanSettings(userId),
  ]);
  const first = user?.name?.trim().split(/\s+/)[0];
  const whose = first ? `${first}'s Needt` : "your Needt";
  const when = settings.morningOn
    ? `Your plan comes here at ${settings.morningTime}.`
    : "Your morning plan is off.";
  return `Linked to ${whose}.\n${when} /settings to change that.`;
}
