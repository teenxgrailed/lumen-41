import { createHash } from "crypto";

import { prisma } from "@/lib/prisma";

/**
 * Undo of a planning run may ignore only moves made by runs nobody asked for. A
 * time the person chose looks the same on the row, so each such run leaves a
 * trail on the tasks it moves: every place in a row that such runs took the
 * task from or gave it, the newest last. Any other change of the place, known
 * or not, breaks the trail by itself, because the row then stands somewhere the
 * trail does not know.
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

/** Older places are forgotten, and an undo that needs them refuses. */
const TRAIL_LENGTH = 20;

/**
 * The trail up to where the task stands now. That is not always its end: an
 * undo of one of the runs puts the task on an earlier place of the trail.
 */
function trailTo(now: string, trail: string | null): string[] {
  const places = trail?.split(">") ?? [];
  const at = places.lastIndexOf(now);
  return at < 0 ? [now] : places.slice(0, at + 1);
}

/** The task stands at `place`, or only runs nobody asked for moved it since. */
export const onlyReplannedSince = (
  place: string,
  row: Placement & { replanTrail: string | null }
): boolean => trailTo(placeKey(row), row.replanTrail).includes(place);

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
    return [...trailTo(placeKey(row), row.replanTrail), placeKey(place)]
      .slice(-TRAIL_LENGTH)
      .join(">");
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
