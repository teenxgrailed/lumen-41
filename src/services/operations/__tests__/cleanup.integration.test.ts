/** The cleanup against PostgreSQL. Runs with CLEANUP_INTEGRATION=1. */
import { addDays, newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

import { LOG_DELETE_BATCH, runDailyCleanup } from "../cleanup";

jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

const describeIntegration =
  process.env.CLEANUP_INTEGRATION === "1" ? describe : describe.skip;
const SOURCE = "cleanup-integration";

describeIntegration("daily cleanup with PostgreSQL", () => {
  afterAll(async () => {
    await prisma.log.deleteMany({ where: { source: SOURCE } });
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
});
