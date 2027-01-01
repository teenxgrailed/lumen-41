import type { SchedulePlan } from "@/services/scheduling/TaskSchedulingService";

import { prisma } from "@/lib/prisma";

/** What a run would do to one task: its first start now and then. */
export interface PlannedMove {
  before: Date | null;
  after: Date | null;
}

/** A plan's moves, against the times the tasks have now. Reads only. */
export async function movesOf(plan: SchedulePlan): Promise<PlannedMove[]> {
  const ids = [...plan.movableIds, ...plan.cutIds];
  // idea-exempt: only the ids the plan chose, and it leaves ideas out.
  const rows = await prisma.task.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      scheduledStart: true,
      scheduledBlocks: {
        orderBy: { start: "asc" },
        take: 1,
        select: { start: true },
      },
    },
  });
  const after = new Map<string, Date>();
  for (const block of plan.result.blocks) {
    const first = after.get(block.taskId);
    if (!first || block.start < first) after.set(block.taskId, block.start);
  }
  return rows.map((row) => ({
    before: row.scheduledStart ?? row.scheduledBlocks[0]?.start ?? null,
    after: after.get(row.id) ?? null,
  }));
}
