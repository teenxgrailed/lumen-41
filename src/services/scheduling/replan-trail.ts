import { createHash } from "crypto";

import { prisma } from "@/lib/prisma";

/**
 * Undo of Plan my day may ignore only moves made by runs nobody asked for. A
 * time the person chose looks the same on the row, so each such run leaves a
 * trail on the tasks it moves: the place the first of them took the task from,
 * and the place the last one put it. Any other change of the place, known or
 * not, breaks the trail by itself, because the row is no longer where the
 * trail ends.
 */
export interface Placement {
  scheduledStart: Date | null;
  scheduledEnd: Date | null;
  lastScheduled: Date | null;
  scheduledBlocks: {
    start: Date;
    end: Date;
    chunkIndex: number;
    isFrozen: boolean;
  }[];
}

export const placementSelect = {
  scheduledStart: true,
  scheduledEnd: true,
  lastScheduled: true,
  scheduledBlocks: {
    select: { start: true, end: true, chunkIndex: true, isFrozen: true },
  },
} as const;

/**
 * Where a task stands, as one short key. `lastScheduled` is in it: a run the
 * person asked for that chose the same time again is a new decision.
 */
export function placeKey(place: Placement): string {
  const time = (date: Date | null) => date?.getTime() ?? null;
  return createHash("sha256")
    .update(
      JSON.stringify([
        time(place.scheduledStart),
        time(place.scheduledEnd),
        time(place.lastScheduled),
        place.scheduledBlocks
          .map((b) => [b.chunkIndex, time(b.start), time(b.end), b.isFrozen])
          .sort((a, b) => Number(a[0]) - Number(b[0])),
      ])
    )
    .digest("hex")
    .slice(0, 24);
}

const parse = (trail: string | null) => {
  const [from, to] = trail?.split(">") ?? [];
  return from && to ? { from, to } : null;
};

/** The task stands at `place`, or only runs nobody asked for moved it since. */
export function onlyReplannedSince(
  place: string,
  row: Placement & { replanTrail: string | null }
): boolean {
  const now = placeKey(row);
  if (now === place) return true;
  const trail = parse(row.replanTrail);
  return trail?.from === place && trail.to === now;
}

/** Reads where the tasks stand before a run nobody asked for moves them. */
export async function startTrail(taskIds: string[]) {
  // idea-exempt: only the ids the plan chose, and it leaves ideas out.
  const rows = await prisma.task.findMany({
    where: { id: { in: taskIds } },
    select: { id: true, replanTrail: true, ...placementSelect },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));

  const to = (taskId: string, place: Placement) => {
    const row = byId.get(taskId);
    if (!row) return null;
    const now = placeKey(row);
    const trail = parse(row.replanTrail);
    return `${trail?.to === now ? trail.from : now}>${placeKey(place)}`;
  };

  return {
    to,
    /** The tasks the run took a place from and gave no new one. */
    async leftWithoutPlace(placedIds: string[]) {
      const placed = new Set(placedIds);
      await Promise.all(
        rows
          .filter((row) => !placed.has(row.id) && row.scheduledStart)
          .map((row) =>
            prisma.task.updateMany({
              where: { id: row.id, scheduledStart: null },
              data: {
                replanTrail: to(row.id, {
                  scheduledStart: null,
                  scheduledEnd: null,
                  lastScheduled: row.lastScheduled,
                  scheduledBlocks: [],
                }),
              },
            })
          )
      );
    },
  };
}
