import { getDayPlan } from "@/services/day-plan";
import type { PlanItemView, PlanView } from "@/services/day-plan/plan";
import { dateFromKey } from "@/services/day-plan/rules";
import { userTimeZone } from "@/services/day-plan/settings";

import { newDate } from "@/lib/date-utils";
import { habitDayKey } from "@/lib/habit-completion-date";

import type { OutgoingMessage, PlanAction } from "./types";

/* Plan rendering for messengers. Kept free of the task-update and rate-limit
 * imports of core.ts so the worker bundle (touch sweep) stays small and never
 * pulls in the HTML sanitizer. Every string follows docs/channels/VOICE.md. */

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const isDone = (item: PlanItemView) =>
  item.status === "completed" || item.resolution === "done";

/**
 * A task handed to a bot through Agent Hub: its title starts with a bot tag,
 * `[grok:Needt Social] Post: ...`. It is the bot's work, so the messenger
 * leaves it out, as Home, Tasks and Calendar do.
 * //todo use isAgentHubTask from @/lib/agent-hub-task once #851 is on main.
 */
export const isBotTask = (title: string | null | undefined) =>
  /^\[[a-z][\w-]*:[^\]]*\]/i.test((title ?? "").trimStart());

/** The rows a message shows: open and done tasks, not ones moved away or bots'. */
export const visibleItems = (plan: PlanView | null) =>
  (plan?.items ?? []).filter(
    (item) =>
      (item.resolution === null || item.resolution === "done") &&
      !isBotTask(item.title)
  );

/** Open tasks of the plan still to do. */
export const openCount = (plan: PlanView | null) =>
  visibleItems(plan).filter((item) => !isDone(item)).length;

/** "Today, Friday" for the plan's own day. */
export function dayTitle(dateKey: string | undefined): string {
  const date = dateKey ? dateFromKey(dateKey) : null;
  return date ? `Today, ${WEEKDAYS[date.getUTCDay()]}` : "Today";
}

export const EMPTY_DAY_TEXT =
  "Nothing planned for today.\nSend me a task, or /add one, and I'll put it in.";

const PLAN_FOOTER = "Tap ✓ as you go. /tasks for the rest.";

/**
 * The plan as a numbered list with a Done/Later pair on every open task.
 * `lead` is the line above the list (a header or what just changed).
 */
export function renderPlan(
  lead: string,
  plan: PlanView | null,
  footer: string | null = PLAN_FOOTER
): { text: string; actions: PlanAction[] } {
  const items = visibleItems(plan);
  if (items.length === 0) {
    return { text: `${lead}\n${EMPTY_DAY_TEXT}`, actions: [] };
  }
  const lines: string[] = [lead];
  const actions: PlanAction[] = [];
  let number = 0;
  for (const item of items) {
    if (isDone(item)) {
      lines.push(`✓ ${item.title}`);
      continue;
    }
    number += 1;
    lines.push(`${number}. ${item.title}`);
    for (const action of ["done", "later"] as const) {
      actions.push({
        taskId: item.taskId,
        action,
        title: item.title,
        dateKey: plan?.date,
      });
    }
  }
  if (footer && actions.length > 0) lines.push("", footer);
  return { text: lines.join("\n"), actions };
}

/** The evening review: the day's count, what is left, and the ask. */
export function renderEvening(plan: PlanView | null): {
  text: string;
  actions: PlanAction[];
} {
  const items = visibleItems(plan);
  const done = items.filter(isDone).length;
  const open = items.filter((item) => !isDone(item));
  const lines = [
    items.length === 0
      ? "🌙 Nothing was planned today."
      : `🌙 Today: ${done} of ${items.length} done.`,
  ];
  if (open.length > 0) {
    lines.push(`Left open: ${open.map((item) => item.title).join(", ")}.`);
  }
  lines.push("Reply with tomorrow's tasks, one per line, or a voice note.");
  const actions: PlanAction[] = open.flatMap((item) =>
    (["done", "later"] as const).map((action) => ({
      taskId: item.taskId,
      action,
      title: item.title,
      dateKey: plan?.date,
    }))
  );
  return { text: lines.join("\n"), actions };
}

/**
 * The morning plan or the evening review of a person, as an outgoing message.
 * The caller decides whether to send it (the touch sweep owns the schedule).
 */
export async function buildTouchMessage(
  userId: string,
  kind: "morning" | "evening",
  now: Date = newDate()
): Promise<OutgoingMessage> {
  const today = habitDayKey(now, await userTimeZone(userId));
  const { plan } = await getDayPlan(userId, today, now);
  const rendered =
    kind === "morning"
      ? renderPlan(`🌅 ${dayTitle(plan?.date ?? today)}`, plan)
      : renderEvening(plan);
  return { kind, ...rendered };
}
