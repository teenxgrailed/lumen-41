import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import {
  HOME_PATH,
  decideStartScreen,
  lastScreenFrom,
  startScreenFrom,
} from "@/lib/needt3/start-screen";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "request-start-screen";

/**
 * Where a signed-in person lands when they open Needt without naming a screen
 * (the bare address, the installed app's start URL, the post-sign-in default):
 * their "Open Needt on" choice, and for "Last screen" the screen they left if
 * that was less than 8 hours ago. A failed read never blocks the entry: Home.
 */
export async function requestStartPath(userId: string): Promise<string> {
  try {
    const row = await prisma.userSettings.findUnique({
      where: { userId },
      select: { prefs: true },
    });
    return decideStartScreen({
      choice: startScreenFrom(row?.prefs),
      last: lastScreenFrom(row?.prefs),
      nowMs: newDate().getTime(),
    }).path;
  } catch (error) {
    logger.warn(
      "Could not read the start screen",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return HOME_PATH;
  }
}
