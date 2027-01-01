/*
 * A delete in a connected calendar cannot be taken back, so it is not made
 * while the person can still press Undo. The event is hidden here (an archived
 * row the sync leaves alone) and a delayed job deletes it at the provider.
 * Undo is the ordinary restore; the job then finds nothing to do.
 */
import { CalDAVCalendarService } from "@/lib/caldav-calendar";
import { newDate } from "@/lib/date-utils";
import { deleteGoogleEvent } from "@/lib/google-calendar";
import { logger } from "@/lib/logger";
import { deleteOutlookEvent } from "@/lib/outlook-calendar";
import { prisma } from "@/lib/prisma";
import { enqueueProviderDelete } from "@/lib/queue/enqueue";

import type { CalendarEventWithFeed } from "@/types/calendar";

const LOG_SOURCE = "DeferredEventDelete";

/** Longer than the toast's Undo stays on screen. */
export const DELETE_UNDO_WINDOW_MS = 10_000;

/** `CalendarEvent.syncStatus` while a delete waits, runs, and once made. */
export const DELETE_WAITING = "DELETING";
export const DELETE_RUNNING = "DELETE_RUNNING";
export const DELETE_DONE = "DELETED";

export type DeleteMode = "single" | "series";

/** A delete still unfinished after this long is given up: the event returns. */
const STUCK_AFTER_MS = 30 * 60_000;

/**
 * The provider says there is nothing to delete: an earlier try got through and
 * only its answer was lost.
 */
function isGone(error: unknown): boolean {
  const { code, status, statusCode, response, message } = (error ?? {}) as {
    code?: unknown;
    status?: unknown;
    statusCode?: unknown;
    response?: { status?: unknown };
    message?: string;
  };
  return (
    [code, status, statusCode, response?.status].some(
      (value) => Number(value) === 404 || Number(value) === 410
    ) ||
    // CalDAV errors carry the status only at the end of the message.
    /: (Not Found|Gone|404|410)$/.test(message ?? "")
  );
}

/** Brings back events whose delete never finished. Returns how many. */
export async function releaseStuckDeletes(): Promise<number> {
  const { count } = await prisma.calendarEvent.updateMany({
    where: {
      syncStatus: { in: [DELETE_WAITING, DELETE_RUNNING] },
      archivedAt: { lt: newDate(newDate().getTime() - STUCK_AFTER_MS) },
    },
    data: { archivedAt: null, syncStatus: null },
  });
  return count;
}

/** The rows that stand and fall with this one. */
async function rowsOf(
  event: { id: string; masterEventId: string | null },
  mode: DeleteMode
) {
  if (mode !== "series") return { id: event.id };
  const head = event.masterEventId ?? event.id;
  return { OR: [{ id: head }, { masterEventId: head }, { id: event.id }] };
}

/**
 * Hides the event and queues its deletion. False when there is no queue: the
 * caller then deletes at once, as before.
 */
export async function holdProviderDelete(
  { id }: { id: string },
  mode: DeleteMode
): Promise<boolean> {
  const event = await prisma.calendarEvent.findUniqueOrThrow({
    where: { id },
    select: { id: true, masterEventId: true },
  });
  const rows = await rowsOf(event, mode);
  // The job names this hold: one left over from an undone delete of the same
  // event must not run the new one early.
  const heldAt = newDate();
  await prisma.calendarEvent.updateMany({
    where: { ...rows, archivedAt: null },
    data: { archivedAt: heldAt, syncStatus: DELETE_WAITING },
  });
  const queued = await enqueueProviderDelete(
    { eventId: event.id, mode, heldAt: heldAt.toISOString() },
    DELETE_UNDO_WINDOW_MS
  ).catch(() => null);
  if (!queued) {
    await prisma.calendarEvent.updateMany({
      where: { ...rows, syncStatus: DELETE_WAITING },
      data: { archivedAt: null, syncStatus: null },
    });
    return false;
  }
  return true;
}

/**
 * Undo of a waiting delete. "late" when the event is already being deleted or
 * gone at the provider; "not-held" when no delete of ours is involved.
 */
export async function releaseProviderDelete(event: {
  id: string;
  masterEventId: string | null;
  syncStatus: string | null;
}): Promise<"restored" | "late" | "not-held"> {
  const status = event.syncStatus;
  if (status === DELETE_RUNNING || status === DELETE_DONE) return "late";
  if (status !== DELETE_WAITING) return "not-held";
  // Conditional, so it cannot cross the job's claim.
  const claimed = await prisma.calendarEvent.updateMany({
    where: { id: event.id, syncStatus: DELETE_WAITING },
    data: { archivedAt: null, syncStatus: null },
  });
  if (claimed.count === 0) return "late";
  const head = event.masterEventId ?? event.id;
  await prisma.calendarEvent.updateMany({
    where: {
      OR: [{ id: head }, { masterEventId: head }],
      syncStatus: DELETE_WAITING,
    },
    data: { archivedAt: null, syncStatus: null },
  });
  return "restored";
}

/**
 * The queued delete. Does nothing when it was undone. When the provider keeps
 * refusing (`lastAttempt`) the event comes back, so the app tells the truth.
 */
export async function runProviderDelete(
  input: { eventId: string; mode: DeleteMode; heldAt: string },
  lastAttempt: boolean
): Promise<void> {
  // RUNNING too: a worker restarted in the middle runs its job again.
  const claimed = await prisma.calendarEvent.updateMany({
    where: {
      id: input.eventId,
      syncStatus: { in: [DELETE_WAITING, DELETE_RUNNING] },
      archivedAt: newDate(input.heldAt),
    },
    data: { syncStatus: DELETE_RUNNING },
  });
  if (claimed.count === 0) return;

  const event = await prisma.calendarEvent.findUnique({
    where: { id: input.eventId },
    include: { feed: { include: { account: true } } },
  });
  if (!event) return;
  const rows = await rowsOf(event, input.mode);
  try {
    const { feed, externalEventId } = event;
    if (!feed.accountId || !feed.account || !externalEventId) {
      throw new Error("The calendar is no longer connected");
    }
    const userId = feed.userId!;
    if (feed.type === "GOOGLE" && feed.url) {
      await deleteGoogleEvent(
        feed.accountId,
        userId,
        feed.url,
        externalEventId,
        input.mode
      );
    } else if (feed.type === "OUTLOOK" && feed.url) {
      await deleteOutlookEvent(
        feed.accountId,
        userId,
        feed.url,
        externalEventId,
        input.mode
      );
    } else if (feed.type === "CALDAV" && (feed.url || feed.caldavPath)) {
      await new CalDAVCalendarService(feed.account).deleteEvent(
        // The stored row; the app's event type is a narrower view of it.
        event as unknown as CalendarEventWithFeed,
        (feed.url || feed.caldavPath)!,
        externalEventId,
        input.mode,
        userId
      );
    } else {
      throw new Error("The calendar cannot be written to");
    }
  } catch (error) {
    if (!isGone(error)) {
      logger.error(
        "A waiting event delete failed",
        {
          eventId: input.eventId,
          error: error instanceof Error ? error.message : String(error),
          lastAttempt,
        },
        LOG_SOURCE
      );
      await prisma.calendarEvent.updateMany({
        where: {
          ...rows,
          syncStatus: { in: [DELETE_WAITING, DELETE_RUNNING] },
        },
        data: lastAttempt
          ? { archivedAt: null, syncStatus: null }
          : { syncStatus: DELETE_WAITING },
      });
      throw error;
    }
  }
  await prisma.calendarEvent.updateMany({
    where: { ...rows, syncStatus: { in: [DELETE_WAITING, DELETE_RUNNING] } },
    data: { syncStatus: DELETE_DONE },
  });
}
