/** The cleanup against PostgreSQL. Runs with CLEANUP_INTEGRATION=1. */
import { addDays, newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

import { runDailyCleanup } from "../cleanup";
import { LOG_DELETE_BATCH, deleteExpiredLogs } from "../log-expiry";

jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

const describeIntegration =
  process.env.CLEANUP_INTEGRATION === "1" ? describe : describe.skip;
const SOURCE = "cleanup-integration";
/* A day no other test writes, so the sums are this test's own. */
const DAY = new Date("2019-03-04T00:00:00.000Z");
const DAY_END = new Date("2019-03-05T00:00:00.000Z");

describeIntegration("daily cleanup with PostgreSQL", () => {
  afterAll(async () => {
    await prisma.log.deleteMany({ where: { source: SOURCE } });
    await prisma.logSummary.deleteMany({ where: { day: DAY } });
    await prisma.$disconnect();
  });

  it("removes every expired row, across batches, and nothing else", async () => {
    const row = (expiresAt: Date) => ({
      level: "info",
      message: "m",
      source: SOURCE,
      expiresAt,
    });
    const expired = LOG_DELETE_BATCH + 25;
    await prisma.log.createMany({
      data: [
        ...Array.from({ length: expired }, () => row(addDays(newDate(), -1))),
        ...Array.from({ length: 3 }, () => row(addDays(newDate(), 1))),
      ],
    });

    const summary = await runDailyCleanup();

    expect(summary.failed).toEqual([]);
    expect(summary.logs).toBeGreaterThanOrEqual(expired);
    expect(await prisma.log.count({ where: { source: SOURCE } })).toBe(3);
  });

  const old = (data: object) => ({
    level: "error",
    source: "NeedtWorker",
    message: "Background job failed",
    timestamp: new Date("2019-03-04T10:00:00.000Z"),
    expiresAt: addDays(newDate(), -1),
    ...data,
  });
  const sums = () =>
    prisma.logSummary.findMany({
      where: { day: DAY },
      orderBy: { kind: "asc" },
    });

  it("keeps counts by kind, and none of what a row said about anyone", async () => {
    await prisma.logSummary.deleteMany({ where: { day: DAY } });
    const metadata = {
      queue: "reminders",
      jobName: "sweep-reminders",
      errorName: "TypeError",
      reason: "user u_123 at person@example.test",
      userId: "u_123",
      path: "/book/someone",
    };
    await prisma.log.createMany({
      data: [
        old({ metadata }),
        old({ metadata }),
        old({
          message: "Task not found: u_123",
          source: "made up by a client",
          metadata: { errorName: "SomeoneError", queue: "person@example.test" },
        }),
      ],
    });

    await deleteExpiredLogs();
    await deleteExpiredLogs();

    expect(await sums()).toEqual([
      {
        day: DAY,
        level: "error",
        source: "NeedtWorker",
        kind: "Background job failed · queue=reminders · job=sweep-reminders · error=TypeError",
        count: 2,
      },
      { day: DAY, level: "error", source: "other", kind: "other", count: 1 },
    ]);
    expect(JSON.stringify(await sums())).not.toMatch(/u_123|example|someone/i);
  });

  it("counts nothing when the delete fails, and once when run again", async () => {
    await prisma.logSummary.deleteMany({ where: { day: DAY } });
    await prisma.log.createMany({ data: [old({}), old({})] });
    // The summary is written after the delete, in the same transaction: make
    // that write fail and both must be undone.
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "LogSummary" ADD CONSTRAINT "probe_no_rows" CHECK (count < 0) NOT VALID`
    );
    try {
      await expect(deleteExpiredLogs()).rejects.toThrow();
    } finally {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "LogSummary" DROP CONSTRAINT "probe_no_rows"`
      );
    }
    expect(
      await prisma.log.count({ where: { timestamp: { lt: DAY_END } } })
    ).toBe(2);
    expect(await sums()).toEqual([]);

    await Promise.all([deleteExpiredLogs(), deleteExpiredLogs()]);
    expect((await sums()).map((sum) => sum.count)).toEqual([2]);
  });
});
