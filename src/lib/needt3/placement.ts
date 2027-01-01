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

/**
 * Taking the time or the day off a task means it: planning goes off with them
 * and stays off until the person picks Auto, or a time. Without this the next
 * run put the time straight back. A patch that names a day only moves the
 * task, and one that says `auto` itself has decided.
 */
export function withoutPlacement<T extends V3TaskPatch>(
  patch: T
): T & Pick<V3TaskPatch, "auto"> {
  const noTime = patch.scheduledStart === null && !patch.dueDate;
  return patch.auto === undefined &&
    (noTime || patch.dueDate === null || patch.noSlot === true)
    ? { ...patch, auto: false }
    : patch;
}
