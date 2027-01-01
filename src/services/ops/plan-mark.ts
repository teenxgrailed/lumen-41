import type { OpClient } from "./types";

/**
 * What a person decides about a planned task, without where the scheduler put
 * it. Two runs that only move the task leave the same mark; a new day, a pin,
 * a new length, done or Trash leave another.
 */
export async function planMarks(
  tx: OpClient,
  taskIds: string[]
): Promise<Map<string, string>> {
  if (!taskIds.length) return new Map();
  const rows = await tx.task.findMany({
    where: { id: { in: taskIds } },
    select: {
      id: true,
      status: true,
      kind: true,
      assigneeId: true,
      dueDate: true,
      availableFrom: true,
      deadline: true,
      postponedUntil: true,
      estimatedMinutes: true,
      duration: true,
      isAutoScheduled: true,
      scheduleLocked: true,
      isFrozen: true,
      isArchived: true,
      trashedAt: true,
      somedayAt: true,
      scheduledBlocks: { where: { isFrozen: true }, select: { id: true } },
    },
  });
  return new Map(
    rows.map(({ id, scheduledBlocks, ...row }) => [
      id,
      JSON.stringify([
        ...Object.values(row),
        scheduledBlocks.map((block) => block.id).sort(),
      ]),
    ])
  );
}
