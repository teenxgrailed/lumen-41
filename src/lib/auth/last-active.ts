import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "LastActive";
const HOUR_MS = 60 * 60 * 1000;
/** Not seen for this long: nothing plans for them until they come back. */
export const AWAY_AFTER_MS = 14 * 24 * HOUR_MS;
const MAX_REMEMBERED = 5000;

/** Per process, so a busy session does not even reach the database. */
const lastTouch = new Map<string, number>();

/**
 * Records that the person used the app, at most once an hour. Win-back mail
 * and the quarterly check read `User.lastActiveAt`. The database write is
 * conditional (never earlier than an hour after the stored value), so several
 * server processes cannot write more often than that either. A failure is
 * logged and never breaks the request.
 */
export async function touchLastActive(
  userId: string,
  now: Date = newDate()
): Promise<void> {
  const at = now.getTime();
  const seen = lastTouch.get(userId);
  if (seen !== undefined && at - seen < HOUR_MS) return;
  if (lastTouch.size >= MAX_REMEMBERED) lastTouch.clear();
  lastTouch.set(userId, at);
  try {
    // Its own conditional write, so only one request of a return sees it.
    const returned = await prisma.user.updateMany({
      where: {
        id: userId,
        OR: [
          { lastActiveAt: null },
          { lastActiveAt: { lt: newDate(at - AWAY_AFTER_MS) } },
        ],
      },
      data: { lastActiveAt: now },
    });
    if (returned.count > 0) {
      // Loaded here: sign-in has no use for the queue otherwise.
      const { replanOnReturn } = await import(
        "@/services/scheduling/auto-reschedule"
      );
      await replanOnReturn(userId);
      return;
    }
    await prisma.user.updateMany({
      where: {
        id: userId,
        OR: [
          { lastActiveAt: null },
          { lastActiveAt: { lt: newDate(at - HOUR_MS) } },
        ],
      },
      data: { lastActiveAt: now },
    });
  } catch (error) {
    await logger.warn(
      "Could not record last activity",
      { error: error instanceof Error ? error.message : "Unknown" },
      LOG_SOURCE
    );
  }
}

/** For tests. */
export function resetLastActiveMemory(): void {
  lastTouch.clear();
}
