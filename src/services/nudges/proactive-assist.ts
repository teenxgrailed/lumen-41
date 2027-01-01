import { Prisma, ProactiveNudgeType } from "@prisma/client";

import {
  formatInTimeZone,
  fromZonedTime,
  startOfDayInTimeZone,
} from "@/lib/date-utils";
import { canUseAdvancedNudges } from "@/lib/entitlements";
import { HABIT_TASK_SOURCE } from "@/lib/plan-limits";
import { prisma } from "@/lib/prisma";
import { isAgentTitle } from "@/lib/tasks/agent-owned";
import { openTaskWhere } from "@/lib/tasks/open-task";
import { type WeekHours } from "@/lib/work-week";
import { loadWeekHours } from "@/lib/work-week-server";

import { goalCheckInDrafts } from "../goals/check-in";
import { describeGap, longestFreeGap } from "./free-time";

type NudgeDraft = {
  taskId?: string;
  /** Dedupe subject when the nudge is not about a task (a goal check-in). */
  subject?: string;
  type: ProactiveNudgeType;
  timeWindow: string;
  title: string;
  body: string;
  deepLink: string;
};

function inQuietHours(
  now: Date,
  timeZone: string,
  start?: string | null,
  end?: string | null
) {
  if (!start || !end) return false;
  const time = formatInTimeZone(now, timeZone, "HH:mm");
  return start < end
    ? time >= start && time < end
    : time >= start || time < end;
}

/**
 * What is left of today's working ranges (epoch ms), from that weekday's own
 * hours: a day that is off has none, a split day has two. Starts on the next
 * quarter hour, since a gap that began a minute ago is not news.
 */
export function remainingWorkWindows(
  week: WeekHours,
  weekday: number,
  dayWindow: string,
  timeZone: string,
  now: Date
): Array<{ start: number; end: number }> {
  const entry = week.find((day) => day.day === weekday);
  if (!entry?.on) return [];
  const quarter = 15 * 60_000;
  const from = Math.ceil(now.getTime() / quarter) * quarter;
  return entry.ranges
    .map((range) => ({
      start: Math.max(
        fromZonedTime(`${dayWindow}T${range.start}:00`, timeZone).getTime(),
        from
      ),
      end: fromZonedTime(`${dayWindow}T${range.end}:00`, timeZone).getTime(),
    }))
    .filter((window) => window.end > window.start);
}

/** The days a habit holds: the habit has reminders of its own. */
const NOT_A_HABIT_DAY = {
  AND: [{ OR: [{ source: null }, { source: { not: HABIT_TASK_SOURCE } }] }],
} satisfies Prisma.TaskWhereInput;

/**
 * "2 hours opened up": the longest stretch of what is left of today's work
 * hours that no calendar event or placed task touches, while open tasks still
 * have no time. Without those tasks "Fill it" would have nothing to place, so
 * nothing is said.
 */
async function freeTimeDraft(
  userId: string,
  timeZone: string,
  now: Date,
  dayWindow: string
): Promise<NudgeDraft | null> {
  const weekday = Number(formatInTimeZone(now, timeZone, "i")) % 7;
  const windows = remainingWorkWindows(
    await loadWeekHours(userId),
    weekday,
    dayWindow,
    timeZone,
    now
  );
  if (windows.length === 0) return null;
  const window = {
    start: Math.min(...windows.map((w) => w.start)),
    end: Math.max(...windows.map((w) => w.end)),
  };

  const unplaced = await prisma.task.count({
    where: {
      userId,
      ...openTaskWhere(),
      ...NOT_A_HABIT_DAY,
      isArchived: false,
      status: { not: "completed" },
      scheduledStart: null,
    },
  });
  if (unplaced === 0) return null;

  const [events, placed] = await Promise.all([
    prisma.calendarEvent.findMany({
      where: {
        archivedAt: null,
        allDay: false,
        feed: { userId, enabled: true },
        start: { lt: new Date(window.end) },
        end: { gt: new Date(window.start) },
      },
      select: { start: true, end: true },
      take: 200,
    }),
    prisma.task.findMany({
      where: {
        userId,
        ...openTaskWhere(),
        isArchived: false,
        status: { not: "completed" },
        scheduledStart: { lt: new Date(window.end) },
        scheduledEnd: { gt: new Date(window.start) },
      },
      select: { scheduledStart: true, scheduledEnd: true },
      take: 200,
    }),
  ]);
  const busy = [
    ...events.map((e) => ({ start: e.start.getTime(), end: e.end.getTime() })),
    ...placed.flatMap((t) =>
      t.scheduledStart && t.scheduledEnd
        ? [
            {
              start: t.scheduledStart.getTime(),
              end: t.scheduledEnd.getTime(),
            },
          ]
        : []
    ),
  ];
  // The longest gap across the day's ranges, so a lunch break is not "free".
  const gap =
    windows
      .map((w) => longestFreeGap(w, busy))
      .filter((g): g is NonNullable<typeof g> => g !== null)
      .sort((a, b) => b.end - b.start - (a.end - a.start))[0] ?? null;
  if (!gap) return null;
  const { range, hours } = describeGap(gap, (ms) =>
    formatInTimeZone(new Date(ms), timeZone, "HH:mm")
  );
  return {
    type: ProactiveNudgeType.FREE_TIME,
    timeWindow: dayWindow,
    title: `${hours} hours free today`,
    body: `${range} is open, ${unplaced} ${unplaced === 1 ? "task has" : "tasks have"} no time yet`,
    deepLink: "/today",
  };
}

/**
 * Overdue means the due day is before today in the person's zone (the owner
 * rule in lib/needt3/task-day.ts). A task due today is not overdue for the
 * whole day, even though its stored midnight instant is already past.
 */
export function isDeadlineOverdue(
  deadline: Date | null,
  now: Date,
  timeZone: string
) {
  return Boolean(deadline && deadline < startOfDayInTimeZone(now, timeZone));
}

/**
 * Tasks the agent hub created for an escalation or a "no capable agent" alert
 * (legacy rows: nothing writes them any more). They are the hub's, not the
 * person's, so they get no overdue, deadline or focus nudge.
 */
async function hubOwnedTaskIds(userId: string, taskIds: string[]) {
  if (taskIds.length === 0) return new Set<string>();
  const items = await prisma.hubItem.findMany({
    where: {
      userId,
      OR: [
        { escalationTaskId: { in: taskIds } },
        { noAgentTaskId: { in: taskIds } },
      ],
    },
    select: { escalationTaskId: true, noAgentTaskId: true },
    take: 250,
  });
  return new Set(
    items.flatMap((item) =>
      [item.escalationTaskId, item.noAgentTaskId].filter((id): id is string =>
        Boolean(id)
      )
    )
  );
}

export async function generateProactiveNudges(now = new Date()) {
  const users = await prisma.user.findMany({
    select: {
      id: true,
      userSettings: { select: { timeZone: true } },
      focusPreferences: {
        select: { quietHoursStart: true, quietHoursEnd: true },
      },
    },
  });
  let created = 0;
  for (const user of users) {
    const timeZone = user.userSettings?.timeZone || "UTC";
    if (
      inQuietHours(
        now,
        timeZone,
        user.focusPreferences?.quietHoursStart,
        user.focusPreferences?.quietHoursEnd
      )
    ) {
      continue;
    }
    const dayWindow = formatInTimeZone(now, timeZone, "yyyy-MM-dd");
    const drafts: NudgeDraft[] = [];
    const latestOverflowRun = await prisma.schedulingRun.findFirst({
      where: {
        userId: user.id,
        finishedAt: { gte: new Date(now.getTime() - 24 * 60 * 60_000) },
        unscheduled: { not: Prisma.DbNull },
      },
      orderBy: { finishedAt: "desc" },
      select: { id: true, unscheduled: true },
    });
    if (
      latestOverflowRun &&
      Array.isArray(latestOverflowRun.unscheduled) &&
      latestOverflowRun.unscheduled.length > 0
    ) {
      drafts.push({
        type: ProactiveNudgeType.OVERBOOKED_DAY,
        timeWindow: dayWindow,
        title: `${latestOverflowRun.unscheduled.length} task${latestOverflowRun.unscheduled.length === 1 ? "" : "s"} did not fit`,
        body: "Today's plan is over capacity",
        deepLink: `/today?run=${latestOverflowRun.id}`,
      });
    }

    const entitlement = await canUseAdvancedNudges(user.id);
    if (entitlement.allowed) {
      const free = await freeTimeDraft(user.id, timeZone, now, dayWindow);
      if (free) drafts.push(free);
      const tasks = await prisma.task.findMany({
        where: {
          userId: user.id,
          ...openTaskWhere(),
          ...NOT_A_HABIT_DAY,
          isArchived: false,
          status: { not: "completed" },
          OR: [
            { deadline: { not: null } },
            { dueDate: { not: null } },
            { scheduledStart: { not: null } },
          ],
        },
        select: {
          id: true,
          title: true,
          deadline: true,
          dueDate: true,
          scheduledStart: true,
          scheduledEnd: true,
          estimatedMinutes: true,
          duration: true,
          focusSessions: {
            where: {
              startedAt: { gte: new Date(now.getTime() - 24 * 60 * 60_000) },
            },
            select: { id: true },
            take: 1,
          },
        },
        take: 250,
      });
      const hubTaskIds = await hubOwnedTaskIds(
        user.id,
        tasks.map((task) => task.id)
      );
      for (const task of tasks) {
        // Work an agent made for itself or another agent is not the person's
        // to be nudged about; hub alerts have their own path.
        if (isAgentTitle(task.title) || hubTaskIds.has(task.id)) continue;
        const deadline = task.deadline ?? task.dueDate;
        if (isDeadlineOverdue(deadline, now, timeZone)) {
          drafts.push({
            taskId: task.id,
            type: ProactiveNudgeType.OVERDUE_TASK,
            timeWindow: dayWindow,
            title: task.title,
            body: "Overdue",
            deepLink: `/today?task=${task.id}`,
          });
        } else if (
          deadline &&
          (task.estimatedMinutes ?? task.duration ?? 30) * 60_000 >
            deadline.getTime() - now.getTime()
        ) {
          drafts.push({
            taskId: task.id,
            type: ProactiveNudgeType.DEADLINE_UNREACHABLE,
            timeWindow: dayWindow,
            title: task.title,
            body: "Deadline at risk: not enough time left",
            deepLink: `/today?task=${task.id}`,
          });
        }
        if (
          task.scheduledStart &&
          task.scheduledStart < new Date(now.getTime() - 15 * 60_000) &&
          task.scheduledEnd &&
          task.scheduledEnd > new Date(now.getTime() - 24 * 60 * 60_000) &&
          task.focusSessions.length === 0
        ) {
          drafts.push({
            taskId: task.id,
            type: ProactiveNudgeType.MISSED_FOCUS,
            timeWindow: `${dayWindow}:${formatInTimeZone(task.scheduledStart, timeZone, "HH")}`,
            title: task.title,
            body: "Its focus block has not started",
            deepLink: `/focus?task=${task.id}`,
          });
        }
      }
    }

    drafts.push(...(await goalCheckInDrafts(user.id, timeZone, now)));

    for (const { subject, ...draft } of drafts) {
      const dedupeKey = [
        subject ?? draft.taskId ?? "day",
        draft.type,
        draft.timeWindow,
      ].join(":");
      const result = await prisma.proactiveNudge.createMany({
        data: [{ userId: user.id, dedupeKey, ...draft }],
        skipDuplicates: true,
      });
      created += result.count;
    }
  }
  return { created };
}
