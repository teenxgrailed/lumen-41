import { isFeatureEnabled } from "@/lib/feature-flags";
import { AUTO_RESCHEDULE } from "@/lib/feature-flags-keys";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { enqueueReschedule } from "@/lib/queue/enqueue";

const LOG_SOURCE = "AutoReschedule";

/**
 * Queues a scheduler run for everybody the `auto_reschedule` flag is on for.
 * With no flag row, the normal state, it reads one row and stops.
 */
export async function sweepAutoReschedule(): Promise<{ queued: number }> {
  const flag = await prisma.featureFlag.findUnique({
    where: { key: AUTO_RESCHEDULE },
    select: { key: true },
  });
  if (!flag) return { queued: 0 };

  // No settings row means there is nothing to plan.
  const users = await prisma.user.findMany({
    where: { autoScheduleSettings: { isNot: null }, sandboxKind: null },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  let queued = 0;
  for (const { id } of users) {
    if (!(await isFeatureEnabled(AUTO_RESCHEDULE, id))) continue;
    // One waiting run per person: a second sweep adds none.
    await enqueueReschedule(id);
    queued += 1;
  }
  if (queued) logger.info("Queued scheduled replans", { queued }, LOG_SOURCE);
  return { queued };
}
