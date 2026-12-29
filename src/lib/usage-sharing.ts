import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { sendUmamiEvent } from "@/lib/umami-server";
import { sharesUsage } from "@/lib/usage-pref";

const LOG_SOURCE = "UsageSharing";

/**
 * The only way an event that belongs to one account leaves for Umami (the app
 * website), from the web app, the worker or a script. The account's "Share
 * usage data" switch is read before every send; if it cannot be read, nothing
 * is sent. Never throws.
 */
export async function sendAccountEvent(
  userId: string,
  name: string,
  data: Parameters<typeof sendUmamiEvent>[1],
  distinctId?: string
): Promise<void> {
  try {
    const settings = await prisma.userSettings.findUnique({
      where: { userId },
      select: { prefs: true },
    });
    if (!sharesUsage(settings?.prefs)) return;
  } catch (error) {
    logger.warn(
      "Usage preference not read, event not sent",
      { name, error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return;
  }
  await sendUmamiEvent(name, data, "app", distinctId);
}
