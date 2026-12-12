/**
 * One owner for the evening. The day plan's evening touch ("Close the day")
 * says what is left of the day, habits included; the habit evening push and
 * the habit check-in say the same thing about habits alone. Left alone the
 * three land inside one minute at the default times (21:00 each), so while the
 * evening touch is going to speak, the two habit pushes stay quiet.
 */
import { startOfDayInTimeZone } from "@/lib/date-utils";
import { dayPlanTouchesEnabled } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";

import {
  DEFAULT_TIMES,
  inTouchWindow,
  isValidZone,
  localMoment,
} from "./touch-clock";

/**
 * True while the day plan's evening touch covers this person's evening: the
 * touch is on for them and it either went out since local midnight, or its
 * window is open right now and it has not gone out yet. Outside both (the
 * window closed without a send, or it opens later) the habit pushes keep
 * their own say, so nothing is lost when the touch had nothing to send.
 */
export async function dayPlanEveningCovers(
  userId: string,
  timeZone: string | null | undefined,
  now: Date
): Promise<boolean> {
  if (!isValidZone(timeZone)) return false;
  if (!(await dayPlanTouchesEnabled(userId))) return false;
  const row = await prisma.planSettings.findUnique({
    where: { userId },
    select: { eveningOn: true, eveningTime: true, lastEveningAt: true },
  });
  if (row && !row.eveningOn) return false;
  const sentToday =
    row?.lastEveningAt != null &&
    row.lastEveningAt.getTime() >=
      startOfDayInTimeZone(now, timeZone).getTime();
  if (sentToday) return true;
  const { minutes } = localMoment(now, timeZone);
  return inTouchWindow(minutes, row?.eveningTime ?? DEFAULT_TIMES.evening);
}
