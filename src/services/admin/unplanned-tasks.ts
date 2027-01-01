import { newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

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
  notes: string[];
  generatedAt: string;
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
  return {
    from,
    ...computeUnplannedTasks(rows),
    notes: [
      "The flags are read as they are now: a task switched to or from Auto later counts as it stands today.",
      "Left out: our own accounts, tasks the setup wrote, samples, repeats and tasks that came in by sync. A task deleted for good is not seen.",
    ],
    generatedAt: now.toISOString(),
  };
}
