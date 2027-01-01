import type { V3TaskPatch } from "@/lib/needt3/map";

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
