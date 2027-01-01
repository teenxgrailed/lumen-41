import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import {
  PERIODIC_JOBS,
  type PeriodicJob,
  intervalMs,
  toleranceMs,
} from "@/lib/queue/periodic";

const LOG_SOURCE = "PeriodicRuns";

const byId = new Map(PERIODIC_JOBS.map((job) => [job.id, job]));

/* Rows of the HTTP cron routes, which are not on the worker's list. */
const CRON_ROUTE_INTERVALS_MS: Record<string, number> = {
  reschedule: 30 * 60_000,
  "calendar-sync": 15 * 60_000,
};

/** When this process last wrote each job's success. */
const written = new Map<string, number>();

async function write(id: string, data: Record<string, unknown>) {
  try {
    await prisma.cronState.upsert({
      where: { id },
      update: data,
      // `lastStartedAt` of a listed job is when it was first seen; a job with
      // no good run yet counts its lateness from there.
      create: { id, lastStartedAt: newDate(), ...data },
    });
  } catch (error) {
    written.delete(id);
    await logger.warn(
      "Could not record a periodic run",
      { id, error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
  }
}

export async function recordPeriodicRegistration(id: string) {
  await write(id, {});
}

/**
 * A good run. A job that runs every minute is not written every minute: the
 * row is refreshed often enough to stay well inside the tolerance.
 */
export async function recordPeriodicSuccess(id: string | undefined) {
  const job = id ? byId.get(id) : undefined;
  if (!job) return;
  const now = newDate().getTime();
  const gap = (toleranceMs(job) - intervalMs(job)) / 2;
  const last = written.get(job.id);
  if (last !== undefined && now - last < gap) return;
  written.set(job.id, now);
  await write(job.id, { lastSucceededAt: newDate(), lastError: null });
}

export async function recordPeriodicFailure(
  id: string | undefined,
  error: unknown
) {
  const job = id ? byId.get(id) : undefined;
  if (!job) return;
  // The next good run writes at once and clears the error.
  written.delete(job.id);
  const message = error instanceof Error ? error.message : String(error);
  await write(job.id, { lastError: message.slice(0, 500) });
}

export interface PeriodicState {
  id: string;
  lastStartedAt: Date | null;
  lastSucceededAt: Date | null;
  lastError: string | null;
  expectedIntervalMs: number;
  neverRan: boolean;
  overdue: boolean;
}

function stateOf(
  id: string,
  row:
    | {
        lastStartedAt: Date | null;
        lastSucceededAt: Date | null;
        lastError: string | null;
      }
    | undefined,
  job: PeriodicJob | undefined,
  now: number
): PeriodicState {
  const expected = job
    ? intervalMs(job)
    : (CRON_ROUTE_INTERVALS_MS[id] ?? 30 * 60_000);
  const since = row?.lastSucceededAt ?? (job ? row?.lastStartedAt : null);
  const tolerance = job ? toleranceMs(job) : expected * 1.5;
  return {
    id,
    lastStartedAt: row?.lastStartedAt ?? null,
    lastSucceededAt: row?.lastSucceededAt ?? null,
    lastError: row?.lastError ?? null,
    expectedIntervalMs: expected,
    neverRan: !row?.lastSucceededAt,
    // No row at all: the worker never registered it.
    overdue: !since || now - since.getTime() > tolerance,
  };
}

/** Every listed job, then any other `CronState` row. Reads the database only. */
export async function periodicStates(): Promise<PeriodicState[]> {
  const rows = await prisma.cronState.findMany({ orderBy: { id: "asc" } });
  const found = new Map(rows.map((row) => [row.id, row]));
  const now = newDate().getTime();
  return [
    ...PERIODIC_JOBS.map((job) => stateOf(job.id, found.get(job.id), job, now)),
    ...rows
      .filter((row) => !byId.has(row.id))
      .map((row) => stateOf(row.id, row, undefined, now)),
  ];
}

/** The short field a morning check reads: what is late, and since when. */
export const overdueJobs = (states: readonly PeriodicState[]) =>
  states
    .filter((state) => state.overdue)
    .map(({ id, lastSucceededAt }) => ({ id, lastSucceededAt }));
