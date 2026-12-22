/**
 * A stage with nothing under it borrows the project's loose tasks that are due
 * in its week. Read time only: nothing is written, no `dependsOnId` is set, so
 * the scheduler never sees it. Pure.
 *
 * Why: "Keep as roadmap" (see `roadmap-suggest.ts`) groups the open tasks by
 * the week they are due and turns the LAST task of each group into the stage.
 * The rest of the group stays a loose task, so without this every kept stage
 * looked empty. The rules below rebuild the same grouping from the lead's due
 * date, so the timeline shows what the suggestion showed.
 *
 *   - only a stage with no steps and no linked task borrows;
 *   - a done stage borrows nothing (it is over; an archived stage is not read
 *     at all);
 *   - a stage whose lead has no due date borrows nothing (there is no week to
 *     match);
 *   - a lead due before this week is the "Overdue" group: it borrows the open
 *     tasks that are overdue; otherwise it borrows the tasks due in its week;
 *   - a task that waits on a stage (`dependsOnId`) is linked already and is
 *     never borrowed; a task goes under at most one stage, the first one in
 *     the order given.
 */
import type { StagePill } from "@/lib/needt3/roadmap-stages";
import { weekStart } from "@/lib/needt3/roadmap-suggest";

/** A task that could be borrowed. */
export interface BorrowTask {
  id: string;
  title: string;
  done: boolean;
  isMilestone: boolean;
  /** "YYYY-MM-DD", local; null = no date. */
  dueDate: string | null;
  /** The task it waits on (`dependsOnId`). */
  dependsOnId: string | null;
}

/** A stage, in the order tasks are handed out. */
export interface BorrowStage {
  id: string;
  /** Done (a closed stage borrows nothing). */
  done: boolean;
  /** "YYYY-MM-DD", local: the due date of the stage's own task. */
  dueDate: string | null;
  /** It already has steps or linked tasks. */
  hasContent: boolean;
}

export interface BorrowedPill extends StagePill {
  borrowed: true;
}

const OVERDUE = "overdue";

/** The group a day falls in: "overdue", or the Monday of its week. */
export function groupOf(day: string, thisWeek: string): string {
  const start = weekStart(day);
  return start < thisWeek ? OVERDUE : start;
}

/**
 * Stage id -> the tasks it borrows (open, due that week, oldest due first;
 * ties keep the order of `tasks`). Stages that borrow nothing are absent.
 * `today` is "YYYY-MM-DD" in the person's day.
 */
export function borrowStageTasks(
  stages: readonly BorrowStage[],
  tasks: readonly BorrowTask[],
  today: string
): Map<string, BorrowedPill[]> {
  const out = new Map<string, BorrowedPill[]>();
  const thisWeek = weekStart(today);
  const stageIds = new Set(tasks.filter((t) => t.isMilestone).map((t) => t.id));
  for (const s of stages) stageIds.add(s.id);

  const free = tasks
    .filter(
      (t) =>
        !t.done &&
        !t.isMilestone &&
        t.dueDate &&
        // Waits on a stage: it is that stage's task, not a loose one.
        !(t.dependsOnId && stageIds.has(t.dependsOnId))
    )
    .map((t, i) => ({ t, i, group: groupOf(t.dueDate as string, thisWeek) }))
    .sort(
      (a, b) =>
        (a.t.dueDate as string).localeCompare(b.t.dueDate as string) ||
        a.i - b.i
    );

  const taken = new Set<string>();
  for (const s of stages) {
    if (s.done || s.hasContent || !s.dueDate) continue;
    const group = groupOf(s.dueDate, thisWeek);
    const mine = free.filter((f) => f.group === group && !taken.has(f.t.id));
    if (!mine.length) continue;
    for (const f of mine) taken.add(f.t.id);
    out.set(
      s.id,
      mine.map(({ t }) => ({
        id: t.id,
        title: t.title,
        done: false,
        borrowed: true as const,
      }))
    );
  }
  return out;
}
