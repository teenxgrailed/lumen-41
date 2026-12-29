import { pushOwnerAlert } from "@/services/agent-hub/alerts";
// The touch module alone: the channels index pulls the Telegram renderer and
// its sanitizer, which must stay out of the worker bundle.
import { sendChannelTouch } from "@/services/channels/touch";

import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

import { DAILY_AGENT_PURPOSE } from "./prompt";
import { dailyAgentEnabled, getDailyAgent } from "./service";

const LOG_SOURCE = "daily-agent-alerts";
const SWEEP_BATCH = 200;
/** Where the next sweep continues, so every row is visited in turn. */
let cursor: string | null = null;
/** The status screen. Connections has no daily agent card (hidden 19.12.26). */
export const DAILY_AGENT_URL = "/agents?tab=agents";

/**
 * One alert per occurrence that turns the daily agent yellow or red (design
 * decision 5): a push, plus a line in Telegram when the person linked it. The
 * key is stored with a guarded update first, so two workers never both send.
 * Green clears the key. Never throws.
 */
export async function sweepDailyAgentHealth(now: Date = newDate()) {
  let alerted = 0;
  try {
    const rows = await prisma.hubRecurrence.findMany({
      where: { purpose: DAILY_AGENT_PURPOSE, active: true },
      select: {
        id: true,
        userId: true,
        workspaceId: true,
        healthAlertKey: true,
      },
      take: SWEEP_BATCH,
      orderBy: { id: "asc" },
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    cursor = rows.length === SWEEP_BATCH ? rows[rows.length - 1].id : null;
    for (const row of rows) {
      if (!(await dailyAgentEnabled(row.userId))) continue;
      const view = await getDailyAgent(row, now);
      const status = view.health.status;
      if (status === "green") {
        if (row.healthAlertKey) {
          await prisma.hubRecurrence.updateMany({
            where: { id: row.id, healthAlertKey: row.healthAlertKey },
            data: { healthAlertKey: null },
          });
        }
        continue;
      }
      if (status !== "yellow" && status !== "red") continue;
      const key = view.health.key ?? `${status}:none`;
      if (row.healthAlertKey === key) continue;
      const claimed = await prisma.hubRecurrence.updateMany({
        where: { id: row.id, healthAlertKey: row.healthAlertKey },
        data: { healthAlertKey: key },
      });
      if (claimed.count !== 1) continue;
      const title =
        status === "red"
          ? "Your daily agent has not run for 2 days"
          : "Your daily agent missed a run";
      const body = `${view.health.reason} Open Needt to check its setup.`;
      const push = await pushOwnerAlert(row.userId, {
        title,
        body,
        url: DAILY_AGENT_URL,
        tag: `daily-agent-${row.id}`,
      });
      if (push.skipped) {
        // Quiet hours or digest hold the push, and Telegram follows the same
        // hours: give the key back so a later sweep sends both.
        await prisma.hubRecurrence.updateMany({
          where: { id: row.id, healthAlertKey: key },
          data: { healthAlertKey: row.healthAlertKey },
        });
        continue;
      }
      await sendChannelTouch(row.userId, {
        kind: "reply",
        text: `${title}. ${body}`,
        actions: [],
      });
      alerted += 1;
    }
  } catch (error) {
    await logger.error(
      "Daily agent health sweep failed",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
  }
  return { alerted };
}
