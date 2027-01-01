import { AWAY_AFTER_MS } from "@/lib/auth/last-active";
import { newDate } from "@/lib/date-utils";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { AUTO_RESCHEDULE } from "@/lib/feature-flags-keys";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { enqueueAutoPlan, enqueueEditReplan } from "@/lib/queue/enqueue";

const LOG_SOURCE = "AutoReschedule";

const flagHasRow = async () =>
  !!(await prisma.featureFlag.findUnique({
    where: { key: AUTO_RESCHEDULE },
    select: { key: true },
  }));

/**
 * The first visit after a long absence: planned again at once (with Undo),
 * not at the next hour.
 */
export async function replanOnReturn(userId: string): Promise<void> {
  if (!(await flagHasRow())) return;
  if (await isFeatureEnabled(AUTO_RESCHEDULE, userId)) {
    await enqueueAutoPlan(userId);
  }
}

/**
 * The run after a person's edit, behind the same flag as the others: without
 * the flag's row one row is read and nothing is queued.
 */
export async function replanAfterEdit(
  userId: string,
  taskIds: string[]
): Promise<void> {
  if (!(await flagHasRow())) return;
  if (await isFeatureEnabled(AUTO_RESCHEDULE, userId)) {
    await enqueueEditReplan(userId, taskIds);
  }
}

/**
 * Queues a scheduler run for everybody the `auto_reschedule` flag is on for.
 * With no flag row, the normal state, it reads one row and stops.
 */
export async function sweepAutoReschedule(): Promise<{ queued: number }> {
  if (!(await flagHasRow())) return { queued: 0 };

  // No settings row means there is nothing to plan. People away longer than
  // two weeks are left alone: a run would move tasks in their calendar and
  // remind them of things they have left.
  const users = await prisma.user.findMany({
    where: {
      autoScheduleSettings: { isNot: null },
      sandboxKind: null,
      lastActiveAt: { gte: newDate(newDate().getTime() - AWAY_AFTER_MS) },
    },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  let queued = 0;
  for (const { id } of users) {
    if (!(await isFeatureEnabled(AUTO_RESCHEDULE, id))) continue;
    // One waiting run per person: a second sweep adds none.
    await enqueueAutoPlan(id);
    queued += 1;
  }
  if (queued) logger.info("Queued scheduled replans", { queued }, LOG_SOURCE);
  return { queued };
}
