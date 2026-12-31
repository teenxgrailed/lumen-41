import type { Prisma } from "@prisma/client";

import { logger } from "@/lib/logger";
import { firstRunLocalePatch } from "@/lib/needt3/locale-defaults";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "FirstRunLocale";

/**
 * What `LocaleFirstRun` does on the first load of the app, for a person who
 * connects an AI before ever opening it: a zone still at the UTC default
 * becomes the browser's. Without it the scheduler would read 9 to 17 as UTC.
 * A zone the person chose is never replaced. Never throws: a connection does
 * not fail over a clock.
 */
export async function applyFirstRunLocale(
  userId: string,
  browser: { timeZone: unknown; locale: unknown }
): Promise<void> {
  try {
    const stored = await prisma.userSettings.findUnique({
      where: { userId },
      select: {
        timeZone: true,
        weekStartDay: true,
        timeFormat: true,
        prefs: true,
      },
    });
    if (!stored) return;
    const prefs =
      stored.prefs &&
      typeof stored.prefs === "object" &&
      !Array.isArray(stored.prefs)
        ? (stored.prefs as Record<string, unknown>)
        : {};
    const patch = firstRunLocalePatch(
      { ...stored, prefs },
      {
        timeZone:
          typeof browser.timeZone === "string" ? browser.timeZone : null,
        language:
          typeof browser.locale === "string" && browser.locale.length <= 35
            ? browser.locale
            : null,
      }
    );
    // Only a zone is worth a write here; the app marks the rest itself.
    if (!patch?.timeZone) return;
    await prisma.userSettings.updateMany({
      where: { userId, timeZone: stored.timeZone },
      data: { ...patch, prefs: patch.prefs as Prisma.InputJsonObject },
    });
  } catch (error) {
    await logger.warn(
      "First-run time zone not saved",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
  }
}
