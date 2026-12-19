import { statfs } from "node:fs/promises";
import os from "node:os";

import { newDate } from "@/lib/date-utils";
import { resolveBuildSha } from "@/lib/health/build-sha";
import { logger } from "@/lib/logger";

const LOG_SOURCE = "HostStatus";

const GB = 1024 ** 3;

/** Free space the host needs before a deploy: at least this is "ok". */
export const HOST_DISK_OK_FREE_GB = 10;
/** Below this the verdict is "critical"; between the two it is "low". */
export const HOST_DISK_CRITICAL_FREE_GB = 5;

export type HostVerdict = "ok" | "low" | "critical";

export interface DiskUsage {
  path: string;
  totalGb: number;
  freeGb: number;
  usedPercent: number;
}

export interface HostStatus {
  disk: DiskUsage | null;
  /** The `/app` mount, only when it is a different filesystem from `/`. */
  appDisk: DiskUsage | null;
  memory: { totalGb: number; freeGb: number; usedPercent: number };
  loadavg: [number, number, number];
  buildSha: string;
  verdict: HostVerdict;
  /** The free space the verdict was decided on (the smaller of the mounts). */
  verdictFreeGb: number | null;
  checkedAt: string;
}

const round = (value: number, digits = 2) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/**
 * Pure verdict from free disk space in GB: `ok` at 10 GB or more, `low` from
 * 5 up to 10, `critical` below 5. Unknown space (null, NaN) is `critical`:
 * a check that cannot see the disk must not pass a deploy.
 */
export function hostVerdict(freeGb: number | null): HostVerdict {
  if (freeGb === null || !Number.isFinite(freeGb)) return "critical";
  if (freeGb >= HOST_DISK_OK_FREE_GB) return "ok";
  if (freeGb >= HOST_DISK_CRITICAL_FREE_GB) return "low";
  return "critical";
}

interface StatfsLike {
  bsize: number | bigint;
  blocks: number | bigint;
  bavail: number | bigint;
}

/** Disk figures from a `statfs` result; `bavail` is what a process can use. */
export function diskUsageFromStatfs(
  path: string,
  stats: StatfsLike
): DiskUsage {
  const blockSize = Number(stats.bsize);
  const total = Number(stats.blocks) * blockSize;
  const free = Number(stats.bavail) * blockSize;
  return {
    path,
    totalGb: round(total / GB),
    freeGb: round(free / GB),
    usedPercent: total > 0 ? round(((total - free) / total) * 100, 1) : 0,
  };
}

async function readDisk(path: string): Promise<DiskUsage | null> {
  try {
    return diskUsageFromStatfs(path, await statfs(path));
  } catch (error) {
    await logger.warn(
      "Could not read disk usage",
      { path, error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return null;
  }
}

/** Disk, memory, load and build of the host this container runs on. */
export async function getHostStatus(): Promise<HostStatus> {
  const [disk, app] = await Promise.all([readDisk("/"), readDisk("/app")]);
  // `/app` is only worth showing when it is its own filesystem.
  const appDisk =
    app && (!disk || app.totalGb !== disk.totalGb || app.freeGb !== disk.freeGb)
      ? app
      : null;

  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const [one, five, fifteen] = os.loadavg();

  const frees = [disk, appDisk]
    .filter((entry): entry is DiskUsage => entry !== null)
    .map((entry) => entry.freeGb);
  const verdictFreeGb = frees.length ? Math.min(...frees) : null;

  return {
    disk,
    appDisk,
    memory: {
      totalGb: round(totalMem / GB),
      freeGb: round(freeMem / GB),
      usedPercent:
        totalMem > 0 ? round(((totalMem - freeMem) / totalMem) * 100, 1) : 0,
    },
    loadavg: [round(one), round(five), round(fifteen)],
    buildSha: resolveBuildSha(),
    verdict: hostVerdict(verdictFreeGb),
    verdictFreeGb,
    checkedAt: newDate().toISOString(),
  };
}
