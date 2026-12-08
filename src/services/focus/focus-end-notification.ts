import { pushTitle } from "@/services/push/copy";
import { PUSH_TARGET_SELECT, pushTargetsOf } from "@/services/push/targets";
import { deliverPush } from "@/services/reminders/reminder-delivery";

import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { focusDoneUrl } from "@/lib/needt3/focus-done";
import { prisma } from "@/lib/prisma";
import { scheduleFocusEnd } from "@/lib/queue/enqueue";
import { publishRealtimeEvent } from "@/lib/realtime/publish";

import { focusEndsAt } from "./focus-end-job";

const LOG_SOURCE = "focusEndNotification";
/** A job that fires a little early waits for the real end. */
const EARLY_TOLERANCE_MS = 5_000;

export type FocusEndResult =
  | { sent: false; reason: "gone" | "over" | "paused" | "rescheduled" }
  | { sent: true; pushes: number; enabled: boolean };

/**
 * The delayed job's body. It re-reads the session instead of trusting the
 * job: a session that was stopped, paused or extended after the job was queued
 * must stay quiet (or move the job) even if its removal failed.
 */
export async function deliverFocusEnded(
  sessionId: string
): Promise<FocusEndResult> {
  const session = await prisma.focusSession.findUnique({
    where: { id: sessionId },
    include: {
      task: { select: { title: true, status: true } },
      user: {
        select: {
          ...PUSH_TARGET_SELECT,
          notificationSettings: { select: { focusEnded: true } },
        },
      },
    },
  });
  if (!session) return { sent: false, reason: "gone" };
  if (session.endedAt) return { sent: false, reason: "over" };
  if (session.pausedAt) return { sent: false, reason: "paused" };

  const endsAt = focusEndsAt(session);
  if (!endsAt) return { sent: false, reason: "over" };
  if (endsAt.getTime() - newDate().getTime() > EARLY_TOLERANCE_MS) {
    await scheduleFocusEnd(session.id, endsAt);
    return { sent: false, reason: "rescheduled" };
  }

  const enabled = session.user.notificationSettings?.focusEnded ?? true;
  const label = session.task?.title ?? session.intention?.trim() ?? "Focus";
  const hasLabel = Boolean(session.task?.title ?? session.intention?.trim());
  const title = hasLabel ? pushTitle(label) : "Focus done";
  const message = `${label} · ${session.plannedMinutes} min`;
  const pushText = hasLabel
    ? `Focus done · ${session.plannedMinutes} min`
    : `${session.plannedMinutes} min session`;
  const tag = `focus-end:${session.id}`;

  let pushes = 0;
  if (enabled) {
    // A session on an open task asks "Done?": the push opens the app on that
    // ask, and a browser that shows actions offers "Mark done".
    const openTask =
      session.taskId && session.task && session.task.status !== "completed"
        ? session.taskId
        : null;
    const payload = openTask
      ? {
          title,
          body: pushText,
          url: focusDoneUrl(openTask),
          taskId: openTask,
          tag,
        }
      : { title, body: pushText, url: "/today", tag };
    const results = await Promise.allSettled(
      pushTargetsOf(session.user).map((subscription) =>
        deliverPush(subscription, payload)
      )
    );
    pushes = results.filter(
      (result) => result.status === "fulfilled" && result.value
    ).length;
  }

  // Any open app refreshes its Focus UI; it shows the notice only when the
  // setting is on.
  try {
    await publishRealtimeEvent(session.userId, "focus-ended", {
      sessionId: session.id,
      status: enabled ? "notify" : "silent",
      message,
    });
  } catch (error) {
    await logger.warn(
      "Could not publish the Focus ended event",
      {
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      },
      LOG_SOURCE
    );
  }
  return { sent: true, pushes, enabled };
}
