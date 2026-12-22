/**
 * "All projects" rows: pure helpers for what each row says and in what order
 * the rows come. Nothing here reads or writes.
 *
 *   - a project with no stages shows its next 1-3 open tasks (`pickNextTasks`);
 *   - rows are ordered by `sortLanes`: projects with a current stage first,
 *     then the most recent activity, then the name;
 *   - archived projects and projects with no tasks at all are not drawn until
 *     the person asks for "Show all" (`splitLanes`).
 */
import type { RoadmapLane } from "@/lib/needt3/roadmap-stages";

/** What `pickNextTasks` needs of an open task. */
export interface NextTaskInput {
  id: string;
  title: string;
  /** Due date; any string that sorts by time (ISO). Null sorts last. */
  dueDate: string | Date | null;
  createdAt: string | Date;
}

const time = (v: string | Date | null | undefined): number => {
  if (v == null) return Number.POSITIVE_INFINITY;
  const t = (v instanceof Date ? v : new Date(v)).getTime();
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
};

/** The next open tasks of a project: due soonest first, undated by age; at most `limit`. */
export function pickNextTasks(
  tasks: readonly NextTaskInput[],
  limit = 3
): { id: string; title: string }[] {
  return [...tasks]
    .sort(
      (a, b) =>
        time(a.dueDate) - time(b.dueDate) ||
        time(a.createdAt) - time(b.createdAt) ||
        (a.id < b.id ? -1 : 1)
    )
    .slice(0, limit)
    .map((t) => ({ id: t.id, title: t.title }));
}

const activityOf = (lane: RoadmapLane): number =>
  lane.lastActivity ? new Date(lane.lastActivity).getTime() : 0;

/**
 * The row order: a project with a current stage first, then the one changed
 * most recently, then by name. Stable: equal rows keep the order they came in.
 */
export function sortLanes(lanes: readonly RoadmapLane[]): RoadmapLane[] {
  return lanes
    .map((lane, i) => ({ lane, i }))
    .sort((a, b) => {
      const ca = a.lane.current ? 0 : 1;
      const cb = b.lane.current ? 0 : 1;
      if (ca !== cb) return ca - cb;
      const act = activityOf(b.lane) - activityOf(a.lane);
      if (act !== 0) return act;
      const name = a.lane.name.localeCompare(b.lane.name);
      return name !== 0 ? name : a.i - b.i;
    })
    .map((x) => x.lane);
}

/** A row that is only noise by default: archived, or a project with nothing in it. */
export const isQuietLane = (lane: RoadmapLane): boolean =>
  lane.archived || lane.empty;

/** The rows drawn by default and the ones kept behind "Show all". */
export function splitLanes(lanes: readonly RoadmapLane[]): {
  shown: RoadmapLane[];
  hidden: RoadmapLane[];
} {
  const shown: RoadmapLane[] = [];
  const hidden: RoadmapLane[] = [];
  for (const lane of lanes) (isQuietLane(lane) ? hidden : shown).push(lane);
  return { shown, hidden };
}
