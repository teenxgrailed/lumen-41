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
 *                 that is neither done nor blocked. At most one;
 *   - `next`    - every other open, unblocked stage.
 *
 * Each stage wears one of the six folder looks (`folder-style.ts`): the one
 * the person set, else the looks in turn by position (1, 2 ... 6, 1 ...).
 */
import {
  FOLDER_STYLES,
  type FolderStyleId,
  isFolderStyle,
} from "@/lib/needt3/folder-style";

export const ROADMAP_SOURCES = ["project", "projects", "goals"] as const;
export type RoadmapSource = (typeof ROADMAP_SOURCES)[number];

export type StageStatus = "done" | "current" | "next" | "blocked";

export interface StagePill {
  id: string;
  title: string;
  done: boolean;
}

/** What the service reads for one stage. */
export interface StageInput {
  id: string;
  title: string;
  done: boolean;
  /** It waits on an open task (`dependsOnId`), or every open task in it does. */
  blocked: boolean;
  pills: readonly StagePill[];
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
}

export interface BuiltRoadmap {
  stages: RoadmapStage[];
  currentId: string | null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The stage order: the person's own order first (ids they placed), then
 * `roadmapOrder` ascending, then the natural position. A stage the person has
 * not placed keeps its place after the placed ones.
 */
export function orderStages(
  inputs: readonly StageInput[],
  order: readonly string[]
): StageInput[] {
  const placed = new Map(order.map((id, i) => [id, i]));
  return [...inputs].sort((a, b) => {
    const pa = placed.get(a.id);
    const pb = placed.get(b.id);
    if (pa !== undefined && pb !== undefined) return pa - pb;
    if (pa !== undefined) return -1;
    if (pb !== undefined) return 1;
    const ra = a.roadmapOrder ?? Number.POSITIVE_INFINITY;
    const rb = b.roadmapOrder ?? Number.POSITIVE_INFINITY;
    if (ra !== rb) return ra < rb ? -1 : 1;
    return a.natural - b.natural;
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
  return ordered.find((s) => !s.done && !s.blocked)?.id ?? null;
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

/** The look a stage wears: the saved one, else the looks in turn. */
export function stageStyle(
  id: string,
  position: number,
  styles: Readonly<Record<string, number>>
): { style: FolderStyleId; set: boolean } {
  const saved = styles[id];
  if (isFolderStyle(saved)) return { style: saved, set: true };
  return { style: FOLDER_STYLES[position % FOLDER_STYLES.length], set: false };
}

export function buildStages(
  inputs: readonly StageInput[],
  pref: RoadmapPrefData = EMPTY_PREF
): BuiltRoadmap {
  const ordered = orderStages(inputs, pref.order);
  const currentId = currentStageId(ordered, pref.pinnedId);
  const stages = ordered.map((s, i): RoadmapStage => {
    const look = stageStyle(s.id, i, pref.styles);
    return {
      id: s.id,
      index: i + 1,
      number: pad(i + 1),
      title: s.title,
      status: stageStatus(s, currentId),
      pills: s.pills,
      style: look.style,
      styleSet: look.set,
      pinned: pref.pinnedId === s.id && currentId === s.id,
      doneCount: s.pills.filter((p) => p.done).length,
      totalCount: s.pills.length,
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
