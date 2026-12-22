/**
 * A suggested roadmap for a project that has no stages yet: built from the
 * work that already exists, so the screen is never an empty page. Pure.
 *
 *   - `board`: the project has a plan board and its tasks form a
 *     `dependsOnId` chain: those tasks, in chain order, are the stages (the
 *     same set `POST /api/roadmap/stages` makes without `taskIds`);
 *   - `dates`: otherwise the open tasks that have a due date, grouped by the
 *     week they are due (overdue first), the first four groups as stages. A
 *     due week alone is weak evidence that tasks belong together, so the
 *     groups are named plainly as weeks ("This week", never after one of their
 *     tasks), tasks without a date stay out, and the person sees every task in
 *     its group and can take one out before keeping the roadmap. Keeping it
 *     makes a new stage per group and links each task to it
 *     (`roadmapStageId`); no task of the project becomes the stage;
 *   - `none`: the project has no open tasks.
 */
import { boardMilestoneIds } from "@/lib/needt3/roadmap-board";
import type { StagePill } from "@/lib/needt3/roadmap-stages";

/** What the builder needs of a task (a `V3Task` has all of it). */
export interface SuggestTask {
  id: string;
  title: string;
  done: boolean;
  /** "YYYY-MM-DD", local; null = no date. */
  dueDate: string | null;
  /** The task it waits on (`dependsOnId`). */
  blockedBy: string | null;
  /** ISO creation time: the order of ties and the board's natural order. */
  createdAt?: string | null;
  /** Its steps (shown as pills of a board stage). */
  parts?: readonly { id: string; title: string; done: boolean }[];
}

export interface SuggestedStage {
  key: string;
  /** The week ("This week") or the board task's title. */
  title: string;
  /** Board: the existing task that becomes the stage. Dates: null, the stage is new. */
  leadId: string | null;
  /** Board: the stage's steps (capped). Dates: every task of the group, each one can be taken out. */
  pills: StagePill[];
  /** Tasks in the group (board: the stage's steps). */
  count: number;
  done: boolean;
}

export interface RoadmapSuggestion {
  from: "board" | "dates" | "none";
  stages: SuggestedStage[];
  /** Open tasks the project has. */
  open: number;
  /** Open tasks that fall outside the suggested stages (no date, or a later week). */
  rest: number;
}

/**
 * The groups to send to `POST /api/roadmap/stages` for a date suggestion: each
 * stage's tasks minus the ones the person took out; a group left empty is
 * dropped.
 */
export function groupsToKeep(
  stages: readonly SuggestedStage[],
  removed: ReadonlySet<string>
): { title: string; taskIds: string[] }[] {
  return stages
    .map((s) => ({
      title: s.title,
      taskIds: s.pills.map((p) => p.id).filter((id) => !removed.has(id)),
    }))
    .filter((g) => g.taskIds.length > 0);
}

export const SUGGEST_GROUPS = 4;
const MAX_BOARD = 12;
const MAX_PILLS = 8;
const DAY = 86_400_000;

const key = (d: Date) =>
  `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
const parse = (day: string) => new Date(`${day}T00:00:00Z`);

/** Monday of the week a "YYYY-MM-DD" day is in, as "YYYY-MM-DD". */
export function weekStart(day: string): string {
  const d = parse(day);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  return key(new Date(d.getTime() - dow * DAY));
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** The name of a week group, from the current week's Monday. */
export function weekLabel(start: string, thisWeek: string): string {
  if (start < thisWeek) return "Overdue";
  const gap = Math.round(
    (parse(start).getTime() - parse(thisWeek).getTime()) / DAY
  );
  if (gap === 0) return "This week";
  if (gap === 7) return "Next week";
  const d = parse(start);
  return `Week of ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

const byDueThenAge = (a: SuggestTask, b: SuggestTask) =>
  (a.dueDate ?? "9999-99-99").localeCompare(b.dueDate ?? "9999-99-99") ||
  (a.createdAt ?? "").localeCompare(b.createdAt ?? "") ||
  a.id.localeCompare(b.id);

const pill = (t: SuggestTask): StagePill => ({
  id: t.id,
  title: t.title,
  done: t.done,
});

/**
 * The suggestion for one project. `tasks` are the project's tasks (done ones
 * too: the board chain is read over all of them, as the server does).
 * `today` is "YYYY-MM-DD" in the person's day.
 */
export function suggestRoadmap(
  tasks: readonly SuggestTask[],
  opts: { hasBoard: boolean; today: string; groups?: number }
): RoadmapSuggestion {
  const open = tasks.filter((t) => !t.done);
  const none: RoadmapSuggestion = {
    from: "none",
    stages: [],
    open: open.length,
    rest: 0,
  };

  if (opts.hasBoard) {
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const chain = boardMilestoneIds(
      tasks.map((t, i) => ({
        id: t.id,
        dependsOnId: t.blockedBy,
        natural: i,
      }))
    )
      .slice(0, MAX_BOARD)
      .map((id) => byId.get(id)!)
      .filter(Boolean);
    if (chain.length) {
      return {
        from: "board",
        stages: chain.map((t) => ({
          key: t.id,
          title: t.title,
          leadId: t.id,
          pills: (t.parts ?? []).slice(0, MAX_PILLS),
          count: t.parts?.length ?? 0,
          done: t.done,
        })),
        open: open.length,
        rest: open.filter((t) => !chain.some((c) => c.id === t.id)).length,
      };
    }
  }

  if (!open.length) return none;

  const thisWeek = weekStart(opts.today);
  const groups = new Map<string, SuggestTask[]>();
  for (const t of [...open].sort(byDueThenAge)) {
    // No date, no evidence: the task stays out of the suggestion.
    if (!t.dueDate) continue;
    const k = weekStart(t.dueDate);
    // Overdue weeks fold into one group so a stale project does not spend all four.
    const slot = k < thisWeek ? "overdue" : k;
    groups.set(slot, [...(groups.get(slot) ?? []), t]);
  }
  const order = [...groups.keys()].sort((a, b) => {
    const rank = (k: string) => (k === "overdue" ? "0" : `1${k}`);
    return rank(a).localeCompare(rank(b));
  });
  const take = order.slice(0, opts.groups ?? SUGGEST_GROUPS);
  if (!take.length)
    return { ...none, from: "none", open: open.length, rest: open.length };
  const stages = take.map((k): SuggestedStage => {
    const list = groups.get(k)!;
    return {
      key: k,
      title: k === "overdue" ? "Overdue" : weekLabel(k, thisWeek),
      leadId: null,
      pills: list.map(pill),
      count: list.length,
      done: false,
    };
  });
  const inGroups = stages.reduce((n, g) => n + g.count, 0);
  return {
    from: "dates",
    stages,
    open: open.length,
    rest: open.length - inGroups,
  };
}

/** What differs between the groups that were sent and the suggestion as it is now. */
export interface SuggestionChange {
  /** Tasks that left the suggestion (done, moved to a stage, deleted, no date any more). */
  left: string[];
  /** Tasks that are now in another group (their due week changed). */
  moved: string[];
}

/**
 * After a save was refused: which of the tasks the person saw are not where
 * they were. `titles` names every task of the suggestion they saw.
 */
export function suggestionChanges(
  sent: readonly { title: string; taskIds: readonly string[] }[],
  titles: ReadonlyMap<string, string>,
  fresh: RoadmapSuggestion
): SuggestionChange {
  const now = new Map<string, string>();
  for (const stage of fresh.stages) {
    for (const p of stage.pills) now.set(p.id, stage.title);
  }
  const out: SuggestionChange = { left: [], moved: [] };
  for (const g of sent) {
    for (const id of g.taskIds) {
      const name = titles.get(id) ?? "A task";
      const where = now.get(id);
      if (where === undefined) out.left.push(name);
      else if (where !== g.title) out.moved.push(name);
    }
  }
  return out;
}

const names = (list: readonly string[]) => {
  const shown = list.slice(0, 3).map((n) => `“${n}”`);
  const more = list.length - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(", ");
};

/** The sentence for the notice that shows the corrected suggestion. */
export function changeLine(change: SuggestionChange): string {
  const parts: string[] = [];
  if (change.left.length)
    parts.push(`${names(change.left)} left the list (done, moved or deleted)`);
  if (change.moved.length)
    parts.push(`${names(change.moved)} moved to another group`);
  if (!parts.length)
    return "Something changed while you were looking. Nothing was saved. The list below is current: keep it again if it is right.";
  return `${parts.join("; ")}. Nothing was saved. The list below is current: check it, then keep it.`;
}
