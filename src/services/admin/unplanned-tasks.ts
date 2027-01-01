import { tasksInCycles } from "@/services/tasks/dependency-cycles";

import { newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";
import { openTaskWhere } from "@/lib/tasks/open-task";

import { ownTaskWhere } from "./cohort";
import {
  STAGING_USER_NAME,
  internalEmailsFromEnv,
  isInternalAccount,
} from "./internal-accounts";

export interface AdminUnplannedTasks {
  /** Tasks created on this UTC day or later. */
  from: string;
  /** Tasks people wrote or asked an assistant for. */
  tasks: {
    total: number;
    /** The scheduler looks after them. */
    auto: number;
    /** Not the scheduler's, but they have a time: set by hand or pinned. */
    timeByHand: number;
    /** Not the scheduler's and without a time: nothing ever places them. */
    neverPlaced: number;
    /** Of `neverPlaced`: done all the same. */
    neverPlacedDone: number;
  };
  people: {
    /** Wrote at least one such task. */
    total: number;
    /** Have at least one in `neverPlaced`. */
    withNeverPlaced: number;
    /** Every task of theirs is in `neverPlaced`. */
    onlyNeverPlaced: number;
  };
  /** Open tasks the scheduler takes, whoever made them: what a new rule moves. */
  planned: PlannedSums;
  accounts: AccountSums;
  notes: string[];
  generatedAt: string;
}

/** People whose settings no longer have a screen, or do less than they say. */
export interface AccountSums {
  /** Connected Outlook for the calendar. */
  outlook: number;
  /** Of those, with no Outlook calendar in Needt. */
  outlookWithoutCalendar: number;
  /** No `SchedulingPreferences` row and a gap under 15 minutes. */
  shortGapIgnored: number;
  /** Task blocks go to their own calendar. */
  blocksPushed: number;
  /** Open tasks that wait on each other round a circle, and whose they are. */
  dependencyCycles: Reach;
  /**
   * Repeating meetings kept as one row with a rule, by kind of calendar, in
   * calendars that are switched on. Google sends each meeting on its own.
   */
  repeatRules: { calendar: string; events: number; people: number }[];
}

/** A count of tasks and of the people they belong to. */
export interface Reach {
  tasks: number;
  people: number;
}

export interface PlannedSums {
  total: Reach;
  /** A repeat whose day is stored as midnight in the person's zone. */
  repeatLocalDay: Reach;
  /** The same day form, no repeat. */
  localDay: Reach;
  /** A day from the API or an assistant: midnight UTC. */
  utcDay: Reach;
  /** "Not before" is the due day itself: the day is when to do it, not a limit. */
  chosenDay: Reach;
  /** Planning taken off by the person, still on by the scheduler's own flag. */
  switchedOff: Reach;
  /** Habit days; their deadline is the next midnight. */
  habitDays: Reach;
}

export interface PlannedRow {
  assigneeId: string | null;
  isAutoScheduled: boolean;
  dueDate: Date | null;
  availableFrom: Date | null;
  recurrenceRule: string | null;
  habitId: string | null;
}

const DAY = 24 * 60 * 60 * 1000;

export function computePlanned(rows: readonly PlannedRow[]): PlannedSums {
  const reach = (match: (row: PlannedRow) => boolean): Reach => {
    const hits = rows.filter(match);
    return {
      tasks: hits.length,
      people: new Set(hits.map((row) => row.assigneeId)).size,
    };
  };
  // A day written by the API or an assistant is midnight UTC; by the app, not.
  const local = (row: PlannedRow) =>
    row.dueDate !== null && row.dueDate.getTime() % DAY !== 0;
  return {
    total: reach(() => true),
    repeatLocalDay: reach((row) => local(row) && Boolean(row.recurrenceRule)),
    localDay: reach((row) => local(row) && !row.recurrenceRule),
    utcDay: reach((row) => row.dueDate !== null && !local(row)),
    chosenDay: reach(
      (row) =>
        row.dueDate !== null &&
        row.availableFrom?.getTime() === row.dueDate.getTime()
    ),
    switchedOff: reach((row) => !row.isAutoScheduled),
    habitDays: reach((row) => row.habitId !== null),
  };
}

export interface UnplannedTaskRow {
  userId: string | null;
  isAutoScheduled: boolean;
  autoScheduled: boolean;
  scheduledStart: Date | null;
  status: string;
}

export function computeUnplannedTasks(
  rows: readonly UnplannedTaskRow[]
): Pick<AdminUnplannedTasks, "tasks" | "people"> {
  const tasks = {
    total: rows.length,
    auto: 0,
    timeByHand: 0,
    neverPlaced: 0,
    neverPlacedDone: 0,
  };
  const people = new Map<string, { all: number; neverPlaced: number }>();
  for (const row of rows) {
    const person = people.get(row.userId ?? "") ?? { all: 0, neverPlaced: 0 };
    person.all++;
    // The scheduler's own rule (TaskSchedulingService): either flag will do.
    if (row.isAutoScheduled || row.autoScheduled) tasks.auto++;
    else if (row.scheduledStart) tasks.timeByHand++;
    else {
      tasks.neverPlaced++;
      person.neverPlaced++;
      if (row.status === "completed") tasks.neverPlacedDone++;
    }
    people.set(row.userId ?? "", person);
  }
  const each = [...people.values()];
  return {
    tasks,
    people: {
      total: each.length,
      withNeverPlaced: each.filter((p) => p.neverPlaced > 0).length,
      onlyNeverPlaced: each.filter((p) => p.neverPlaced === p.all).length,
    },
  };
}

export function countRepeats(
  feeds: readonly { type: string; userId: string | null }[]
): AccountSums["repeatRules"] {
  const kinds = new Map<string, { events: number; people: Set<string> }>();
  for (const { type, userId } of feeds) {
    const kind = kinds.get(type) ?? { events: 0, people: new Set<string>() };
    kind.events++;
    kind.people.add(userId ?? "");
    kinds.set(type, kind);
  }
  return [...kinds].map(([calendar, { events, people }]) => ({
    calendar,
    events,
    people: people.size,
  }));
}

/** Sums only: no title, person or date of a task leaves this function. */
export async function getAdminUnplannedTasks(
  from: string,
  exclude: readonly string[] = [],
  now: Date = newDate()
): Promise<AdminUnplannedTasks> {
  const accounts = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      sandboxKind: true,
      internal: true,
    },
  });
  const ownerEmails = internalEmailsFromEnv();
  const ids = accounts
    .filter(
      (user) =>
        !exclude.includes(user.id) &&
        !isInternalAccount(user, ownerEmails) &&
        !(user.email === null && user.name === STAGING_USER_NAME)
    )
    .map((user) => user.id);
  const rows = await prisma.task.findMany({
    where: {
      ...ownTaskWhere(ids),
      createdAt: { gte: newDate(`${from}T00:00:00.000Z`) },
    },
    select: {
      userId: true,
      isAutoScheduled: true,
      autoScheduled: true,
      scheduledStart: true,
      status: true,
    },
  });
  const planned = await prisma.task.findMany({
    where: {
      ...openTaskWhere(),
      assigneeId: { in: ids },
      OR: [{ isAutoScheduled: true }, { autoScheduled: true }],
      status: { notIn: ["completed", "in_progress"] },
      somedayAt: null,
      isArchived: false,
      trashedAt: null,
      scheduleLocked: false,
      isFrozen: false,
    },
    select: {
      assigneeId: true,
      isAutoScheduled: true,
      dueDate: true,
      availableFrom: true,
      recurrenceRule: true,
      habitId: true,
    },
  });
  const theirs = { id: { in: ids } };
  const outlook = { some: { provider: "OUTLOOK" } };
  const [
    outlookPeople,
    withoutCalendar,
    shortGapIgnored,
    blocksPushed,
    repeats,
    links,
  ] = await Promise.all([
    prisma.user.count({ where: { ...theirs, connectedAccounts: outlook } }),
    prisma.user.count({
      where: {
        ...theirs,
        connectedAccounts: outlook,
        calendars: { none: { type: "OUTLOOK" } },
      },
    }),
    prisma.user.count({
      where: {
        ...theirs,
        schedulingPreferences: null,
        autoScheduleSettings: { bufferMinutes: { lt: 15 } },
      },
    }),
    prisma.user.count({
      where: {
        ...theirs,
        autoScheduleSettings: { pushTasksToCalendar: true },
      },
    }),
    prisma.calendarEvent.findMany({
      where: {
        archivedAt: null,
        allDay: false,
        recurrenceRule: { not: null },
        feed: { enabled: true, userId: { in: ids } },
      },
      select: { feed: { select: { type: true, userId: true } } },
    }),
    prisma.task.findMany({
      where: {
        ...openTaskWhere(),
        assigneeId: { in: ids },
        dependsOnId: { not: null },
        status: { not: "completed" },
        isArchived: false,
        trashedAt: null,
      },
      select: { id: true, dependsOnId: true, assigneeId: true },
    }),
  ]);
  const circle = tasksInCycles(links);
  const circled = links.filter((link) => circle.has(link.id));
  return {
    from,
    ...computeUnplannedTasks(rows),
    planned: computePlanned(planned),
    accounts: {
      outlook: outlookPeople,
      outlookWithoutCalendar: withoutCalendar,
      shortGapIgnored,
      blocksPushed,
      repeatRules: countRepeats(repeats.map((row) => row.feed)),
      dependencyCycles: {
        tasks: circled.length,
        people: new Set(circled.map((link) => link.assigneeId)).size,
      },
    },
    notes: [
      "The flags are read as they are now: a task switched to or from Auto later counts as it stands today.",
      "Left out: our own accounts, tasks the setup wrote, samples, repeats and tasks that came in by sync. A task deleted for good is not seen.",
    ],
    generatedAt: now.toISOString(),
  };
}
