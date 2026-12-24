import { SubscriptionPlan } from "@prisma/client";

import { getPlan } from "@/lib/entitlements";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { ENERGY_CURVE } from "@/lib/feature-flags-keys";
import { logger } from "@/lib/logger";
import { type Chronotype, isChronotype } from "@/lib/needt3/chronotype";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "SchedulingChronotype";

/**
 * The chronotype a scheduling run may use: the `energy_curve` flag on, a plan
 * above Free and a choice saved. A preference must never stop a run, so a
 * failed read is logged and answers null.
 */
export async function loadSchedulingChronotype(
  userId: string
): Promise<Chronotype | null> {
  try {
    if (!(await isFeatureEnabled(ENERGY_CURVE, userId))) return null;
    if ((await getPlan(userId)) === SubscriptionPlan.FREE) return null;
    const profile = await prisma.energyProfile.findUnique({
      where: { userId },
      select: { chronotype: true },
    });
    return isChronotype(profile?.chronotype) ? profile.chronotype : null;
  } catch (error) {
    logger.warn(
      "Chronotype not read, scheduling without it",
      {
        error: error instanceof Error ? error.message : String(error),
        userId,
      },
      LOG_SOURCE
    );
    return null;
  }
}
