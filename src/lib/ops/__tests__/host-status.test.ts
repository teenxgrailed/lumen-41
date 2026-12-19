import os from "node:os";

import {
  HOST_DISK_CRITICAL_FREE_GB,
  HOST_DISK_OK_FREE_GB,
  diskUsageFromStatfs,
  getHostStatus,
  hostVerdict,
} from "../host-status";

const mockStatfs = jest.fn();
jest.mock("node:fs/promises", () => ({
  statfs: (path: string) => mockStatfs(path),
}));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const GB = 1024 ** 3;
const disk = (totalGb: number, freeGb: number) => ({
  bsize: 4096,
  blocks: (totalGb * GB) / 4096,
  bavail: (freeGb * GB) / 4096,
});

describe("hostVerdict", () => {
  it("is ok from 10 GB, low from 5 up to 10, critical below 5", () => {
    expect(hostVerdict(HOST_DISK_OK_FREE_GB)).toBe("ok");
    expect(hostVerdict(120)).toBe("ok");
    expect(hostVerdict(9.99)).toBe("low");
    expect(hostVerdict(HOST_DISK_CRITICAL_FREE_GB)).toBe("low");
    expect(hostVerdict(4.99)).toBe("critical");
    expect(hostVerdict(0)).toBe("critical");
  });

  it("never passes a disk it cannot see", () => {
    expect(hostVerdict(null)).toBe("critical");
    expect(hostVerdict(Number.NaN)).toBe("critical");
  });
});

describe("diskUsageFromStatfs", () => {
  it("turns blocks into GB and a used percentage", () => {
    expect(diskUsageFromStatfs("/", disk(100, 25))).toEqual({
      path: "/",
      totalGb: 100,
      freeGb: 25,
      usedPercent: 75,
    });
  });

  it("accepts bigint fields and an empty filesystem", () => {
    const usage = diskUsageFromStatfs("/", {
      bsize: BigInt(4096),
      blocks: BigInt(0),
      bavail: BigInt(0),
    });
    expect(usage.usedPercent).toBe(0);
    expect(usage.totalGb).toBe(0);
  });
});

describe("getHostStatus", () => {
  const savedSha = process.env.NEEDT_BUILD_SHA;
  beforeEach(() => {
    mockStatfs.mockReset();
    process.env.NEEDT_BUILD_SHA = "a".repeat(40);
  });
  afterAll(() => {
    if (savedSha === undefined) delete process.env.NEEDT_BUILD_SHA;
    else process.env.NEEDT_BUILD_SHA = savedSha;
  });

  it("reports disk, memory, load and build, and hides an /app that is the same filesystem", async () => {
    mockStatfs.mockResolvedValue(disk(200, 80));
    const status = await getHostStatus();
    expect(status.disk).toMatchObject({ path: "/", freeGb: 80, totalGb: 200 });
    expect(status.appDisk).toBeNull();
    expect(status.verdict).toBe("ok");
    expect(status.verdictFreeGb).toBe(80);
    expect(status.buildSha).toBe("a".repeat(40));
    expect(status.memory.totalGb).toBeCloseTo(os.totalmem() / GB, 1);
    expect(status.loadavg).toHaveLength(3);
    expect(new Date(status.checkedAt).toString()).not.toBe("Invalid Date");
  });

  it("judges by the smaller mount when /app is its own filesystem", async () => {
    mockStatfs.mockImplementation(async (path: string) =>
      path === "/app" ? disk(50, 7) : disk(200, 80)
    );
    const status = await getHostStatus();
    expect(status.appDisk).toMatchObject({ path: "/app", freeGb: 7 });
    expect(status.verdictFreeGb).toBe(7);
    expect(status.verdict).toBe("low");
  });

  it("is critical, not an error, when no disk can be read", async () => {
    mockStatfs.mockRejectedValue(new Error("ENOENT"));
    const status = await getHostStatus();
    expect(status.disk).toBeNull();
    expect(status.verdictFreeGb).toBeNull();
    expect(status.verdict).toBe("critical");
  });
});
