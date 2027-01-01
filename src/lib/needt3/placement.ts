/**
 * Who decides when a task happens, as the card says it.
 *
 * - `auto`   the scheduler places it and may move it (`Task.isAutoScheduled`)
 * - `fixed`  it stays at its time: pinned, or given one with planning off
 * - `off`    it has no time and the scheduler never looks at it
 *
 * The card used to know only the first two and called everything that was not
 * pinned "Auto", also tasks nobody was ever going to place.
 */
import type { V3Task, V3TaskPatch } from "@/lib/needt3/map";

export type Placement = "auto" | "fixed" | "off";

export function placementOf(
  t: Pick<V3Task, "isFixed" | "auto" | "scheduledStart">
): Placement {
  if (t.isFixed) return "fixed";
  if (t.auto) return "auto";
  return t.scheduledStart ? "fixed" : "off";
}

export const PLACEMENT_WORD: Record<Placement, string> = {
  auto: "Auto",
  fixed: "Fixed",
  off: "Not planned",
};

/** Beside the choice, when neither side of it is on. */
export const NOT_PLANNED_HINT =
  "Needt won’t give it a time. Pick Auto to plan it";

/**
 * Whether Needt finds the time. A new task with a day and no clock is Needt's
 * to place: the card says "Auto", and Plan my day looks only at tasks that
 * carry the flag. Without it a task typed in the app never got a time.
 *
 * Stays off for a task the person placed themselves, and for one with no day
 * ("Later", a step of a project): nobody said it belongs to this week. A
 * caller that says `auto` itself is right.
 */
export function withPlacement<T extends V3TaskPatch>(
  draft: T
): T & Pick<V3TaskPatch, "auto"> {
  if (draft.auto !== undefined) return draft;
  const dated = Boolean(draft.dueDate || draft.deadline);
  const placed = Boolean(draft.scheduledStart || draft.isFixed);
  return dated && !placed && !draft.noSlot && !draft.done
    ? { ...draft, auto: true }
    : draft;
}
