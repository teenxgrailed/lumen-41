/**
 * The Roadmap's stages: pure. Stage inputs (already read from the database by
 * `services/roadmap`) and the person's saved look in, ordered stages with a
 * status, a number and a folder look out. Nothing here reads or writes.
 *
 * One rule decides what is "current" (owner, 20.12.2026):
 *   - `done`    - the stage is finished;
 *   - `blocked` - it waits on an open task (`Task.dependsOnId`);
 *   - `current` - the pinned stage when the person pinned one that is not
 *                 done (the pin wins over a blocker too), else the FIRST stage
 *                 that is neither done nor blocked, else (every open stage
 *                 waits) the first open one, so a roadmap that still has work
 *                 always has a stage that glows. At most one;
 *   - `next`    - every other open, unblocked stage.
 *
 * Order (automatic until the person reorders):
 *   - the person's own saved order first (ids they placed);
 *   - then stages with a `roadmapOrder`, ascending;
 *   - then the rest by the `dependsOnId` chain: a stage that waits on another
 *     comes after it (a topological order), ties by creation.
 *
 * A stage whose steps are all done but which is itself still open shows
 * `stepsDone`: the screen offers one button to close it. It never closes by
 * itself.
 *
 * Each stage wears one of the six folder looks (`folder-style.ts`): the one
 * the person set, else the looks in turn by position (see `STAGE_LOOKS`), and
 * a colour of its own (`stageHue`, a name from the Roadmap's stage tokens in
 * roadmap-timeline.css): the number, the node, the pills and the folder all
 * wear it.
 */
import { type FolderStyleId, isFolderStyle } from "@/lib/needt3/folder-style";

export const ROADMAP_SOURCES = ["project", "projects", "goals"] as const;
export type RoadmapSource = (typeof ROADMAP_SOURCES)[number];

export type StageStatus = "done" | "current" | "next" | "blocked";

/** The open task a stage waits on. */
export interface BlockedBy {
  id: string;
  title: string;
}

/**
 * Where a pill comes from: a step of the stage task (`part`), a task linked
 * to it (`linked`, `Task.roadmapStageId`: the only kind that can be taken
 * out from the stage), a task that waits on it (`waits`, `dependsOnId`) or a
 * task of a goal (`goal`).
 */
export type PillVia = "part" | "linked" | "waits";

export interface StagePill {
  id: string;
  title: string;
  done: boolean;
  via?: PillVia;
  /** On a "linked" pill: the stage it is linked to (`Task.roadmapStageId`). */
  roadmapStageId?: string;
}

/** What the service reads for one stage. */
export interface StageInput {
  id: string;
  title: string;
  done: boolean;
  /** It waits on an open task (`dependsOnId`), or every open task in it does. */
  blocked: boolean;
  /** The open task it waits on (what `blocked` is about); null when none. */
  blockedBy?: BlockedBy | null;
  /** The task it waits on (`dependsOnId`), whatever its state: orders the stages. */
  after?: string | null;
  pills: readonly StagePill[];
  /** Done/total of ALL its steps when `pills` is capped for drawing. */
  counts?: { done: number; total: number };
  /** `Task.roadmapOrder` (project source only); null = after the ordered ones. */
  roadmapOrder?: number | null;
  /** The natural position (creation or board order): the final tie-break. */
  natural: number;
}

/** What the person saved for one roadmap (`UserRoadmapPref`). */
export interface RoadmapPrefData {
  /** Stage id -> folder look 1..6. */
  styles: Readonly<Record<string, number>>;
  pinnedId: string | null;
  /** Stage ids in the order the person put them. */
  order: readonly string[];
}

export const EMPTY_PREF: RoadmapPrefData = {
  styles: {},
  pinnedId: null,
  order: [],
};

export interface RoadmapStage {
  id: string;
  /** 1-based position. */
  index: number;
  /** The colour of the stage (a `STAGE_HUES` name): number, node, pills, folder. */
  hue: string;
  /** "01", "02" ... */
  number: string;
  title: string;
  status: StageStatus;
  pills: readonly StagePill[];
  /** The folder look 1..6 this stage wears. */
  style: FolderStyleId;
  /** True when the person set it; false when it is the look "in turn". */
  styleSet: boolean;
  /** True for the stage the person pinned as current. */
  pinned: boolean;
  doneCount: number;
  totalCount: number;
  /** Open stage whose steps are all done: offer "close stage". */
  stepsDone: boolean;
  /** The open task it waits on, whatever its status (a pinned or fallback current stage can wait too). */
  blockedBy: BlockedBy | null;
}

/** One project as a row of "All projects": where it is, not a chain. */
export interface RoadmapLane {
  projectId: string;
  name: string;
  /** The project has milestone stages; false = only its open task count shows. */
  hasStages: boolean;
  /** The project is archived (listed behind "Show all"). */
  archived: boolean;
  /** The project has no tasks at all (listed behind "Show all"). */
  empty: boolean;
  /** ISO time of the project's latest change (a task or the project itself). */
  lastActivity: string | null;
  /** Without stages: its next 1-3 open tasks (due first, then oldest). Else empty. */
  nextTasks: { id: string; title: string }[];
  current: {
    id: string;
    title: string;
    /** ISO time the stage became current (the last stage closed), else created. */
    since: string | null;
    /** Whole days it has been current. */
    days: number | null;
  } | null;
  next: { id: string; title: string } | null;
  /** Stages done / stages (0 / 0 without stages). */
  done: number;
  total: number;
  /** Open tasks of the project (what shows when it has no stages). */
  openTasks: number;
  /** One dot per stage, in order, in the stage's own colour (the row's small map). */
  dots: LaneDot[];
}

/** A stage as a dot on an "All projects" row. */
export interface LaneDot {
  id: string;
  hue: string;
  status: StageStatus;
  title: string;
}

/** Dots a row draws at most; a longer roadmap shows its first stages. */
export const LANE_DOTS_MAX = 8;

export interface BuiltRoadmap {
  stages: RoadmapStage[];
  currentId: string | null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The automatic order: a stage comes after the stage it waits on
 * (`after`), and between stages that are free to go the earlier one by
 * `natural` (creation) goes first. A loop (it cannot be saved, but a read
 * must not hang on one) leaves its stages after the rest, by `natural`.
 */
export function chainOrder<
  T extends { id: string; after?: string | null; natural: number },
>(items: readonly T[]): T[] {
  const ids = new Set(items.map((s) => s.id));
  const waits = new Map<string, string>();
  for (const s of items) {
    if (s.after && s.after !== s.id && ids.has(s.after))
      waits.set(s.id, s.after);
  }
  const byNatural = [...items].sort((a, b) => a.natural - b.natural);
  const out: T[] = [];
  const emitted = new Set<string>();
  while (out.length < items.length) {
    const next = byNatural.find(
      (s) =>
        !emitted.has(s.id) &&
        (!waits.has(s.id) || emitted.has(waits.get(s.id)!))
    );
    // Only a loop leaves nothing free: take the earliest and go on.
    const pick = next ?? byNatural.find((s) => !emitted.has(s.id))!;
    emitted.add(pick.id);
    out.push(pick);
  }
  return out;
}

/**
 * The stage order: the person's own order first (ids they placed), then the
 * stages with a `roadmapOrder` ascending, then the rest in the chain order
 * (see `chainOrder`). A stage the person has not placed keeps its place after
 * the placed ones.
 */
export function orderStages(
  inputs: readonly StageInput[],
  order: readonly string[]
): StageInput[] {
  const placed = new Map(order.map((id, i) => [id, i]));
  const chain = new Map(chainOrder(inputs).map((s, i) => [s.id, i]));
  const at = (s: StageInput) => chain.get(s.id) ?? 0;
  return [...inputs].sort((a, b) => {
    const pa = placed.get(a.id);
    const pb = placed.get(b.id);
    if (pa !== undefined && pb !== undefined) return pa - pb;
    if (pa !== undefined) return -1;
    if (pb !== undefined) return 1;
    const ra = a.roadmapOrder ?? Number.POSITIVE_INFINITY;
    const rb = b.roadmapOrder ?? Number.POSITIVE_INFINITY;
    if (ra !== rb) return ra < rb ? -1 : 1;
    return at(a) - at(b);
  });
}

/** The id of the current stage (or null when none is open), for ordered inputs. */
export function currentStageId(
  ordered: readonly StageInput[],
  pinnedId: string | null
): string | null {
  if (pinnedId) {
    const pinned = ordered.find((s) => s.id === pinnedId);
    if (pinned && !pinned.done) return pinned.id;
  }
  return (
    ordered.find((s) => !s.done && !s.blocked)?.id ??
    ordered.find((s) => !s.done)?.id ??
    null
  );
}

/**
 * Why a stage waits, one line: the title of the open task it waits on.
 * Null when it waits on nothing (or is done).
 */
export function blockedLabel(
  stage: Pick<RoadmapStage, "status" | "blockedBy">
): string | null {
  if (stage.status === "done" || !stage.blockedBy) return null;
  const title = stage.blockedBy.title.trim();
  return title ? `Waits on \u201c${title}\u201d` : "Waits on another task";
}

export function stageStatus(
  stage: Pick<StageInput, "id" | "done" | "blocked">,
  currentId: string | null
): StageStatus {
  if (stage.done) return "done";
  if (stage.id === currentId) return "current";
  if (stage.blocked) return "blocked";
  return "next";
}

/**
 * The colour of each stage by position, as the names of the stage tokens
 * (`--rt-<name>`, `--rt-<name>-deep`, `--rt-<name>-ink` in roadmap-timeline.css,
 * built on the product's `--hue-*` set): blue, yellow, violet, green, coral, pink,
 * then over again. Clean and saturated, no brown, olive or beige, and no grey.
 */
export const STAGE_HUES = [
  "blue",
  "yellow",
  "violet",
  "green",
  "coral",
  "pink",
] as const;
export type StageHue = (typeof STAGE_HUES)[number];

/** The colour of the stage at a 0-based position. */
export function stageHue(position: number): StageHue {
  return STAGE_HUES[position % STAGE_HUES.length];
}

/**
 * The looks in turn, for a stage the person has not styled. Five different
 * ones come before any repeats (the sixth look, App icons, needs connected
 * apps and falls back to Frosted white on a stage, so it is not in the turn).
 */
export const STAGE_LOOKS: readonly FolderStyleId[] = [2, 3, 4, 6, 1];

/** The look a stage wears: the saved one, else the looks in turn. */
export function stageStyle(
  id: string,
  position: number,
  styles: Readonly<Record<string, number>>
): { style: FolderStyleId; set: boolean } {
  const saved = styles[id];
  if (isFolderStyle(saved)) return { style: saved, set: true };
  return { style: STAGE_LOOKS[position % STAGE_LOOKS.length], set: false };
}

export function buildStages(
  inputs: readonly StageInput[],
  pref: RoadmapPrefData = EMPTY_PREF
): BuiltRoadmap {
  const ordered = orderStages(inputs, pref.order);
  const currentId = currentStageId(ordered, pref.pinnedId);
  const stages = ordered.map((s, i): RoadmapStage => {
    const look = stageStyle(s.id, i, pref.styles);
    const doneCount = s.counts?.done ?? s.pills.filter((p) => p.done).length;
    const totalCount = s.counts?.total ?? s.pills.length;
    return {
      id: s.id,
      index: i + 1,
      hue: stageHue(i),
      number: pad(i + 1),
      title: s.title,
      status: stageStatus(s, currentId),
      pills: s.pills,
      style: look.style,
      styleSet: look.set,
      pinned: pref.pinnedId === s.id && currentId === s.id,
      doneCount,
      totalCount,
      stepsDone: !s.done && totalCount > 0 && doneCount === totalCount,
      blockedBy: !s.done ? (s.blockedBy ?? null) : null,
    };
  });
  return { stages, currentId };
}

export function isRoadmapSource(v: unknown): v is RoadmapSource {
  return (
    typeof v === "string" && (ROADMAP_SOURCES as readonly string[]).includes(v)
  );
}

/** The `UserRoadmapPref.scope` of a roadmap. */
export function roadmapScope(
  source: RoadmapSource,
  projectId?: string | null
): string {
  return source === "project" ? `project:${projectId ?? ""}` : source;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * One row of "All projects" from a project's built stages. `next` is the first
 * open stage after the current one (a stage that is done, or earlier than the
 * current one, is not "next"). Without stages only `openTasks` says anything.
 */
export function buildLane(args: {
  projectId: string;
  name: string;
  stages: readonly RoadmapStage[];
  currentId: string | null;
  openTasks: number;
  /** When the current stage became current (see `RoadmapLane.current.since`). */
  since: Date | null;
  now: Date;
  archived?: boolean;
  /** Tasks the project has, done or not (0 = an empty project). */
  allTasks?: number;
  lastActivity?: Date | null;
  nextTasks?: { id: string; title: string }[];
}): RoadmapLane {
  const { stages, currentId } = args;
  const cur = stages.find((s) => s.id === currentId) ?? null;
  const nextStage = cur
    ? (stages.find((s) => s.index > cur.index && s.status !== "done") ?? null)
    : null;
  return {
    projectId: args.projectId,
    name: args.name,
    hasStages: stages.length > 0,
    archived: args.archived ?? false,
    empty: stages.length === 0 && (args.allTasks ?? args.openTasks) === 0,
    lastActivity: args.lastActivity ? args.lastActivity.toISOString() : null,
    nextTasks: stages.length > 0 ? [] : (args.nextTasks ?? []).slice(0, 3),
    current: cur
      ? {
          id: cur.id,
          title: cur.title,
          since: args.since ? args.since.toISOString() : null,
          days: args.since
            ? Math.max(
                0,
                Math.floor((args.now.getTime() - args.since.getTime()) / DAY_MS)
              )
            : null,
        }
      : null,
    next: nextStage ? { id: nextStage.id, title: nextStage.title } : null,
    done: stages.filter((s) => s.status === "done").length,
    total: stages.length,
    openTasks: args.openTasks,
    dots: stages.slice(0, LANE_DOTS_MAX).map((s) => ({
      id: s.id,
      hue: s.hue,
      status: s.status,
      title: s.title,
    })),
  };
}
