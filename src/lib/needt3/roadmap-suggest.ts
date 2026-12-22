/**
 * A suggested roadmap for a project that has no stages yet: built from the
 * work that already exists, so the screen is never an empty page. Pure.
 *
 *   - `board`: the project has a plan board and its tasks form a
 *     `dependsOnId` chain: those tasks, in chain order, are the stages (the
 *     same set `POST /api/roadmap/stages` makes without `taskIds`);
 *   - `dates`: otherwise the open tasks grouped by the week they are due
 *     (overdue first, no date last), the next four groups as stages, each
 *     group's tasks as its pills. The LAST task of a group is the one that
 *     becomes the stage ("Keep as roadmap" marks it as a milestone): the
 *     stage closes when the group's last task does;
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
  /** The group's name ("This week") or the board task's title. */
  title: string;
  /** The task that becomes the stage when the suggestion is kept. */
  leadId: string;
  pills: StagePill[];
  /** Tasks in the group (board: the stage's steps). */
  count: number;
  done: boolean;
}

export interface RoadmapSuggestion {
  from: "board" | "dates" | "none";
  stages: SuggestedStage[];
  /** Task ids to send to `POST /api/roadmap/stages`; null = let the server read the board. */
  taskIds: string[] | null;
  /** Open tasks the project has. */
  open: number;
  /** Open tasks that fall outside the suggested stages. */
  rest: number;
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
    taskIds: null,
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
        taskIds: null,
        open: open.length,
        rest: open.filter((t) => !chain.some((c) => c.id === t.id)).length,
      };
    }
  }

  if (!open.length) return none;

  const thisWeek = weekStart(opts.today);
  const groups = new Map<string, SuggestTask[]>();
  for (const t of [...open].sort(byDueThenAge)) {
    const k = t.dueDate ? weekStart(t.dueDate) : "none";
    // Overdue weeks fold into one group so a stale project does not spend all four.
    const slot = t.dueDate && k < thisWeek ? "overdue" : k;
    groups.set(slot, [...(groups.get(slot) ?? []), t]);
  }
  const order = [...groups.keys()].sort((a, b) => {
    const rank = (k: string) =>
      k === "overdue" ? "0" : k === "none" ? "z" : `1${k}`;
    return rank(a).localeCompare(rank(b));
  });
  const take = order.slice(0, opts.groups ?? SUGGEST_GROUPS);
  const stages = take.map((k): SuggestedStage => {
    const list = groups.get(k)!;
    return {
      key: k,
      title:
        k === "none"
          ? "No date"
          : k === "overdue"
            ? "Overdue"
            : weekLabel(k, thisWeek),
      leadId: list[list.length - 1].id,
      pills: list.slice(0, MAX_PILLS).map(pill),
      count: list.length,
      done: false,
    };
  });
  return {
    from: "dates",
    stages,
    taskIds: stages.map((s) => s.leadId),
    open: open.length,
    rest: order
      .slice(opts.groups ?? SUGGEST_GROUPS)
      .reduce((n, k) => n + groups.get(k)!.length, 0),
  };
}
