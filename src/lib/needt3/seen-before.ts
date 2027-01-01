import type { V3Task, V3TaskPatch } from "./map";

export interface SeenBefore {
  zone: string;
  /** The fields the change writes. */
  fields: Record<string, unknown>;
  /** Fields it does not write, and only holds for as they were. */
  still: Record<string, unknown>;
}

/**
 * What the person saw when they made a change, sent with it so that the server
 * can tell somebody else's edit of the same fields from everything else that
 * writes the row (`src/lib/pwa/offline-task-conflict.ts`). A change to a task
 * put in Trash meanwhile does not hold. Nor does a tick of a repeating task
 * that has moved to another day: this date was ticked already.
 */
export function seenBefore(
  task: V3Task,
  patch: V3TaskPatch,
  zone: string
): SeenBefore {
  const fields: Record<string, unknown> = {};
  for (const key of Object.keys(patch) as (keyof V3TaskPatch)[])
    fields[key] =
      key === "labels"
        ? task.labels.map((label) => label.id).sort()
        : (task[key] ?? null);
  const still: Record<string, unknown> = {};
  if (!("trashedAt" in patch)) still.trashedAt = task.trashedAt ?? null;
  if ("done" in patch && task.repeat && !("dueDate" in patch))
    still.dueDate = task.dueDate;
  return { zone, fields, still };
}
