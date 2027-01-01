import type { SchedulePlan } from "@/services/scheduling/TaskSchedulingService";

import { prisma } from "@/lib/prisma";

/** What a run would do to one task: its first start now and then. */
export interface PlannedMove {
  before: Date | null;
  after: Date | null;
}

export interface TaskMove extends PlannedMove {
  id: string;
  deadline: Date | null;
  /** The end of the last block now and then. */
  beforeEnd: Date | null;
  afterEnd: Date | null;
}

/** First start and last end of every task the plan placed. */
export function spans(plan: SchedulePlan) {
  const found = new Map<string, { start: Date; end: Date }>();
  for (const { taskId, start, end } of plan.result.blocks) {
    const span = found.get(taskId);
    found.set(taskId, {
      start: span && span.start < start ? span.start : start,
      end: span && span.end > end ? span.end : end,
    });
  }
  return found;
}

/** The plan's moves, against the times the tasks have now. Reads only. */
export async function movesOf(plan: SchedulePlan): Promise<TaskMove[]> {
  const ids = [...plan.movableIds, ...plan.cutIds];
  // idea-exempt: only the ids the plan chose, and it leaves ideas out.
  const rows = await prisma.task.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      scheduledStart: true,
      scheduledEnd: true,
      deadline: true,
      scheduledBlocks: {
        orderBy: { start: "asc" },
        select: { start: true, end: true },
      },
    },
  });
  const after = spans(plan);
  return rows.map((row) => ({
    id: row.id,
    deadline: row.deadline,
    before: row.scheduledStart ?? row.scheduledBlocks[0]?.start ?? null,
    beforeEnd: row.scheduledBlocks.at(-1)?.end ?? row.scheduledEnd,
    after: after.get(row.id)?.start ?? null,
    afterEnd: after.get(row.id)?.end ?? null,
  }));
}
