import { operationsQueues } from "@/services/operations/health";

import { newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

/** One kind of failed background job, as sums. */
export interface FailedJobGroup {
  queue: string;
  /** The job's name, and for reminders its kind: "deliver", "digest". */
  job: string;
  reason: string;
  count: number;
  firstAt: string | null;
  lastAt: string | null;
}

export interface AdminDelivery {
  failedJobs: FailedJobGroup[];
  /** Mail the programme sent or skipped, by rule. Codes and links are not in it. */
  mail: {
    rule: string;
    status: string;
    reason: string | null;
    count: number;
    lastAt: string | null;
  }[];
  /** Addresses we no longer write to. */
  suppressed: { reason: string; count: number; lastAt: string | null }[];
  notes: string[];
  generatedAt: string;
}

const REASON_CAP = 120;
/** A queue keeps at most this many failed jobs. */
const KEPT = 500;

/** The reason without anything that could point at a person. */
export function plainReason(reason: string | null | undefined): string {
  const text = (reason ?? "")
    .split("\n")[0]
    .replace(/\S+@\S+/g, "[address]")
    .replace(/https?:\/\/\S+/g, "[link]")
    .replace(/(["'`]).*?\1/g, "[text]")
    .replace(/\b(?=\w*\d)[\w-]{12,}\b/g, "[id]")
    .trim();
  return text.slice(0, REASON_CAP) || "unknown";
}

export interface FailedJobRow {
  queue: string;
  name: string;
  kind?: unknown;
  failedReason?: string | null;
  at: number | null;
}

export function groupFailedJobs(
  rows: readonly FailedJobRow[]
): FailedJobGroup[] {
  const groups = new Map<
    string,
    Omit<FailedJobGroup, "firstAt" | "lastAt"> & { times: number[] }
  >();
  for (const row of rows) {
    const job =
      typeof row.kind === "string" && /^[a-z-]{1,40}$/.test(row.kind)
        ? row.kind
        : row.name;
    const reason = plainReason(row.failedReason);
    const key = JSON.stringify([row.queue, job, reason]);
    const group = groups.get(key) ?? {
      queue: row.queue,
      job,
      reason,
      count: 0,
      times: [],
    };
    group.count++;
    if (row.at) group.times.push(row.at);
    groups.set(key, group);
  }
  const iso = (ms: number) => newDate(ms).toISOString();
  return [...groups.values()]
    .sort((a, b) => b.count - a.count)
    .map(({ times, ...group }) => ({
      ...group,
      firstAt: times.length ? iso(Math.min(...times)) : null,
      lastAt: times.length ? iso(Math.max(...times)) : null,
    }));
}

/** Sums only: no address, subject, person or job data leaves this function. */
export async function getAdminDelivery(
  now: Date = newDate()
): Promise<AdminDelivery> {
  const [jobs, mail, suppressed] = await Promise.all([
    Promise.all(
      operationsQueues().map(async (queue) =>
        (await queue.getFailed(0, KEPT - 1)).map((job) => ({
          queue: queue.name,
          name: job.name,
          kind: (job.data as { kind?: unknown } | undefined)?.kind,
          failedReason: job.failedReason,
          at: job.finishedOn ?? job.timestamp ?? null,
        }))
      )
    ),
    prisma.emailSend.groupBy({
      by: ["ruleKey", "status", "reason"],
      _count: { _all: true },
      _max: { sentAt: true },
    }),
    prisma.emailSuppression.groupBy({
      by: ["reason"],
      _count: { _all: true },
      _max: { createdAt: true },
    }),
  ]);
  return {
    failedJobs: groupFailedJobs(jobs.flat()),
    mail: mail.map((row) => ({
      rule: row.ruleKey,
      status: row.status,
      reason: row.reason ? plainReason(row.reason) : null,
      count: row._count._all,
      lastAt: row._max.sentAt?.toISOString() ?? null,
    })),
    suppressed: suppressed.map((row) => ({
      reason: row.reason,
      count: row._count._all,
      lastAt: row._max.createdAt?.toISOString() ?? null,
    })),
    notes: [
      `A queue keeps its last ${KEPT} failed jobs; older ones are gone.`,
      "Sign-in codes, confirmation links and password resets are not recorded here: only the mail provider knows whether they arrived.",
    ],
    generatedAt: now.toISOString(),
  };
}
