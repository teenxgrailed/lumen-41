import {
  getNotificationPrefs,
  shouldAlert,
} from "@/services/notifications/preferences";
import { pushBody, pushTitle } from "@/services/push/copy";
import {
  PUSH_TARGET_SELECT,
  pushConfigured,
  pushTargetsOf,
} from "@/services/push/targets";
import { deliverPush } from "@/services/reminders/reminder-delivery";
import { ProactiveNudgeType } from "@prisma/client";

import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { isAgentTitle, stripAgentTag } from "@/lib/tasks/agent-owned";

const LOG_SOURCE = "NudgePush";
/** At most this many pushes per person per sweep (every 15 minutes). */
export const MAX_NUDGE_PUSHES_PER_SWEEP = 2;
/** Give the open app this long to show a nudge itself before pushing it. */
const APP_GRACE_MS = 2 * 60_000;
/** A nudge older than this is stale news; it is left to the in-app list. */
const STALE_AFTER_MS = 2 * 60 * 60_000;

/** Nudges whose title is a task's title: an agent's task gets none of them. */
const TASK_NUDGES: ProactiveNudgeType[] = [
  ProactiveNudgeType.OVERDUE_TASK,
  ProactiveNudgeType.DEADLINE_UNREACHABLE,
  ProactiveNudgeType.MISSED_FOCUS,
];

interface QueuedNudge {
  id: string;
  type?: ProactiveNudgeType;
  title: string;
  body: string;
  deepLink: string;
}

interface PlannedPush {
  title: string;
  body: string;
  url: string;
  tag: string;
}

/**
 * What one person gets from one sweep: one push per moment. Several overdue
 * tasks become one "2 tasks overdue" push naming them (one tag, so a later
 * sweep replaces it instead of stacking); everything else is one push each.
 * Tasks an agent made are dropped here too, for rows queued before the
 * generator learned to skip them.
 */
export function planNudgePushes(items: readonly QueuedNudge[]): PlannedPush[] {
  const own = items.filter(
    (nudge) =>
      !(nudge.type && TASK_NUDGES.includes(nudge.type)) ||
      !isAgentTitle(nudge.title)
  );
  const overdue = own.filter(
    (nudge) => nudge.type === ProactiveNudgeType.OVERDUE_TASK
  );
  const planned: PlannedPush[] = [];
  let collapsed = false;
  for (const nudge of own) {
    if (overdue.length > 1 && nudge.type === ProactiveNudgeType.OVERDUE_TASK) {
      if (collapsed) continue;
      collapsed = true;
      planned.push({
        title: `${overdue.length} tasks overdue`,
        body: overdue.map((item) => stripAgentTag(item.title)).join(", "),
        url: "/today",
        tag: "nudge:overdue",
      });
      continue;
    }
    planned.push({
      title: nudge.title,
      body: nudge.body,
      url: nudge.deepLink,
      tag: `nudge:${nudge.id}`,
    });
  }
  return planned;
}

/**
 * Pushes the nudges nobody has seen yet. `ProactiveNudge.deliveredAt` is set
 * when the open app's feed shows a nudge, so a nudge still unset after the
 * grace period means the person is away from the app. Only people who switched
 * "Overdue tasks" on, and who have a device subscribed, get anything.
 */
export async function deliverNudgePushes(now = new Date()) {
  if (!pushConfigured()) return { pushed: 0 };

  const nudges = await prisma.proactiveNudge.findMany({
    where: {
      deliveredAt: null,
      createdAt: {
        gte: new Date(now.getTime() - STALE_AFTER_MS),
        lte: new Date(now.getTime() - APP_GRACE_MS),
      },
      user: {
        notificationSettings: { is: { nudges: true } },
        OR: [
          { pushSubscriptions: { some: {} } },
          { nativePushTokens: { some: {} } },
        ],
      },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      userId: true,
      type: true,
      title: true,
      body: true,
      deepLink: true,
      user: { select: PUSH_TARGET_SELECT },
    },
  });

  const byUser = new Map<string, typeof nudges>();
  for (const nudge of nudges) {
    byUser.set(nudge.userId, [...(byUser.get(nudge.userId) ?? []), nudge]);
  }

  let pushed = 0;
  for (const [userId, items] of byUser) {
    // Quiet hours, the digest and the push channel switch keep it in the bell.
    const allowed = shouldAlert(
      await getNotificationPrefs(userId),
      "overdue",
      "push",
      now
    );
    const chosen = allowed
      ? planNudgePushes(items).slice(0, MAX_NUDGE_PUSHES_PER_SWEEP)
      : [];
    let anyDelivered = false;
    for (const push of chosen) {
      const results = await Promise.allSettled(
        pushTargetsOf(items[0].user).map((subscription) =>
          deliverPush(subscription, {
            title: pushTitle(push.title),
            body: pushBody(push.body),
            url: push.url,
            tag: push.tag,
          })
        )
      );
      if (
        results.some((result) => result.status === "fulfilled" && result.value)
      ) {
        anyDelivered = true;
        pushed += 1;
      }
    }
    // Everything seen by this sweep is closed out, pushed or not, so the same
    // backlog is never replayed on the next one.
    await prisma.proactiveNudge.updateMany({
      where: { id: { in: items.map((nudge) => nudge.id) }, deliveredAt: null },
      data: { deliveredAt: now },
    });
    if (!anyDelivered && chosen.length > 0) {
      await logger.warn(
        "Nudges were not pushed to any device",
        { userId, count: items.length },
        LOG_SOURCE
      );
    }
  }
  return { pushed };
}
