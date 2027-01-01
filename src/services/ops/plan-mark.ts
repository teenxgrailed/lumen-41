import {
  onlyReplannedSince,
  placeKey,
  placementSelect,
} from "@/services/scheduling/replan-trail";
import { createHash } from "crypto";

import { HABIT_TASK_SOURCE } from "@/lib/plan-limits";

import type { OpClient } from "./types";

/**
 * Columns that are not the person's decision about when to do the task: its
 * words, what a planning run writes, and the bookkeeping of sync. Every other
 * column counts, so a new one makes Undo refuse until it is listed here.
 */
const NOT_A_DECISION = new Set([
  "title",
  "description",
  "icon",
  "entry",
  "entryDoneAt",
  "simplifiedAt",
  "ideaCheckedAt",
  "scheduledStart",
  "scheduledEnd",
  "scheduleScore",
  "scheduleAtRisk",
  "placedEstimate",
  "lastScheduled",
  "replanTrail",
  "previousScheduledStart",
  "rescheduleCount",
  "autoScheduled",
  "blockEventId",
  "blockFeedId",
  "blockDirty",
  "lastSyncedAt",
  "externalUpdatedAt",
  "syncStatus",
  "syncError",
  "syncHash",
  "lastTouchedAt",
  "updatedAt",
  // Relations, read on their own.
  "scheduledBlocks",
  "blockedByDependencies",
]);

const read = (tx: OpClient, taskIds: string[]) =>
  tx.task.findMany({
    where: { id: { in: taskIds } },
    include: {
      scheduledBlocks: placementSelect.scheduledBlocks,
      blockedByDependencies: {
        where: { removedAt: null },
        select: { blockerTaskId: true },
      },
    },
  });
type Row = Awaited<ReturnType<typeof read>>[number];

function decisions(row: Row): string {
  const fields = Object.entries(row)
    .filter(
      ([name, value]) =>
        value !== null &&
        !NOT_A_DECISION.has(name) &&
        // A habit's day is hidden or shown by the run itself.
        !(name === "noSlot" && row.source === HABIT_TASK_SOURCE)
    )
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const waitsFor = row.blockedByDependencies.map((d) => d.blockerTaskId).sort();
  return createHash("sha256")
    .update(JSON.stringify([fields, waitsFor]))
    .digest("hex")
    .slice(0, 24);
}

/** What a planning run leaves on a task: the person's decisions, the place. */
export interface PlanMark {
  decisions: string;
  place: string;
}

/**
 * The marks of the tasks a run left at these versions. A task written again
 * since gets none, and Undo keeps the strict rule for it.
 */
export async function planMarks(
  tx: OpClient,
  versions: Map<string, string>
): Promise<Map<string, PlanMark>> {
  if (!versions.size) return new Map();
  const rows = await read(tx, [...versions.keys()]);
  return new Map(
    rows
      .filter((row) => row.updatedAt.toISOString() === versions.get(row.id))
      .map((row) => [
        row.id,
        { decisions: decisions(row), place: placeKey(row) },
      ])
  );
}

/**
 * The marked tasks that only runs nobody asked for have moved since. Anything
 * else, or anything unknown, is the person's.
 */
export async function onlyReplanned(
  tx: OpClient,
  marks: Map<string, PlanMark>
): Promise<Set<string>> {
  if (!marks.size) return new Set();
  const rows = await read(tx, [...marks.keys()]);
  return new Set(
    rows
      .filter((row) => {
        const mark = marks.get(row.id)!;
        return (
          decisions(row) === mark.decisions &&
          onlyReplannedSince(mark.place, row)
        );
      })
      .map((row) => row.id)
  );
}
