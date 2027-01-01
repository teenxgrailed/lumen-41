import { listPersonalTokens } from "@/services/connectors/personal-tokens";

import { isFeatureEnabled } from "@/lib/feature-flags";
import { CONNECT_AI_OFFER } from "@/lib/feature-flags-keys";
import { logger } from "@/lib/logger";
import { mcpResourceAliases } from "@/lib/mcp-config";
import {
  CONNECT_AI_AFTER_CALENDAR,
  CONNECT_AI_NEXT_OPEN,
  CONNECT_AI_PREF,
  CONNECT_AI_SHOWN,
  connectAiPath,
} from "@/lib/onboarding/connect-ai";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "ConnectAiOffer";

/** An app ever signed in to Needt MCP, or there is an access token. */
async function hasConnectedAi(userId: string) {
  const [app, tokens] = await Promise.all([
    prisma.oAuthToken.findFirst({
      where: { userId, resource: { in: mcpResourceAliases() } },
      select: { id: true },
    }),
    listPersonalTokens(userId),
  ]);
  return Boolean(app) || tokens.length > 0;
}

/** Writes the offer's state; false when it was already spent. */
async function writeState(userId: string, state: string) {
  await prisma.userSettings.upsert({
    where: { userId },
    update: {},
    create: {
      userId,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  });
  const patch = JSON.stringify({ [CONNECT_AI_PREF]: state });
  const written = await prisma.$executeRaw`
    UPDATE "UserSettings"
    SET "prefs" = COALESCE("prefs", '{}'::jsonb) || ${patch}::jsonb
    WHERE "userId" = ${userId}
      AND COALESCE("prefs"->>'connectAiOffer', '') <> 'shown'`;
  return written === 1;
}

async function due(userId: string) {
  if (!(await isFeatureEnabled(CONNECT_AI_OFFER, userId))) return false;
  const row = await prisma.userSettings.findUnique({
    where: { userId },
    select: { prefs: true },
  });
  const prefs = row?.prefs as Record<string, unknown> | null | undefined;
  if (prefs?.[CONNECT_AI_PREF] === CONNECT_AI_SHOWN) return false;
  return !(await hasConnectedAi(userId));
}

/**
 * Onboarding has just been written. True: offer now. With a calendar picked
 * the offer waits for Connections, which shows it after that step. `early`:
 * the week was written before the last screens, which may never be reached.
 * Either way the offer is noted, so that closing the page does not lose it.
 * Never fails the end of onboarding.
 */
export async function planConnectAiOffer(
  userId: string,
  {
    calendarChosen,
    firstWeek,
    early = false,
  }: { calendarChosen: boolean; firstWeek: boolean; early?: boolean }
): Promise<boolean> {
  try {
    if (!firstWeek || !(await due(userId))) return false;
    const later = calendarChosen && !early;
    await writeState(
      userId,
      later ? CONNECT_AI_AFTER_CALENDAR : CONNECT_AI_NEXT_OPEN
    );
    return !calendarChosen;
  } catch (error) {
    logger.error(
      "Could not plan the Connect your AI offer",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return false;
  }
}

/**
 * The screen is about to be drawn: spends the offer, so a reload, Back or a
 * second tab never shows it again. A pending one that is no longer due is
 * spent too.
 */
export async function claimConnectAiOffer(userId: string): Promise<boolean> {
  const show = await due(userId);
  const first = await writeState(userId, CONNECT_AI_SHOWN);
  return show && first;
}

/**
 * Needt is being opened. The way to `next` by the offer's screen when the
 * setup was closed before it, else null. Reads only: the screen itself spends
 * the offer. Never stands between a person and their app.
 */
export async function missedConnectAiPath(
  userId: string,
  next: string
): Promise<string | null> {
  try {
    const row = await prisma.userSettings.findUnique({
      where: { userId },
      select: { prefs: true },
    });
    const prefs = row?.prefs as Record<string, unknown> | null | undefined;
    if (prefs?.[CONNECT_AI_PREF] !== CONNECT_AI_NEXT_OPEN) return null;
    return (await due(userId)) ? connectAiPath(next) : null;
  } catch (error) {
    logger.warn(
      "Could not read the Connect your AI offer",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return null;
  }
}
