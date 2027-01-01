import { NextRequest } from "next/server";

import { PATCH } from "@/app/api/auto-schedule-settings/route";
import { scheduleAllTasksForUser } from "@/services/scheduling/TaskSchedulingService";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { ensureNewAccountDefaults } from "@/lib/auth/new-account-defaults";
import { newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

/**
 * The gap between tasks a person sets in Settings is the gap the scheduler
 * keeps, on an account the setup made and on one it did not.
 * Run with SCHEDULING_INTEGRATION=1 and a migrated database.
 */
const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));

describeIntegration.each([
  ["an account the setup made", true],
  ["an account without the setup", false],
])("the gap between tasks, %s", (_, setup) => {
  let userId: string;

  beforeAll(async () => {
    // A Monday morning: run near the end of a day, the second task goes to
    // the next one and the "gap" is a night.
    jest.useFakeTimers({
      now: newDate("2027-01-04T07:00:00Z"),
      doNotFake: [
        "hrtime",
        "nextTick",
        "performance",
        "queueMicrotask",
        "setImmediate",
        "clearImmediate",
        "setInterval",
        "clearInterval",
        "setTimeout",
        "clearTimeout",
      ],
    });
    const user = await prisma.user.create({
      data: { email: `gap.${process.pid}.${Math.random()}@example.test` },
      select: { id: true },
    });
    userId = user.id;
    await ensureNewAccountDefaults(userId);
    await prisma.subscription.create({
      data: { userId, plan: "PRO", status: "ACTIVE" },
    });
    // As `onboarding/server.ts` writes it, with the default answer.
    if (setup)
      await prisma.schedulingPreferences.create({
        data: { userId, bufferMinutes: 15, minBreakMinutes: 15 },
      });
    jest.mocked(authenticateRequest).mockResolvedValue({ userId } as never);
    await prisma.task.createMany({
      data: ["A", "B"].map((title) => ({
        title,
        status: "todo",
        userId,
        assigneeId: userId,
        estimatedMinutes: 30,
        isAutoScheduled: true,
      })),
    });
  });
  afterAll(async () => {
    jest.useRealTimers();
    await prisma.task.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  const gapAfter = async (bufferMinutes: number) => {
    const response = await PATCH(
      new NextRequest("http://localhost:3000/api/auto-schedule-settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ bufferMinutes }),
      })
    );
    expect(response?.status).toBe(200);
    await scheduleAllTasksForUser(userId, {});
    const [first, second] = await prisma.task.findMany({
      where: { userId },
      orderBy: { scheduledStart: "asc" },
    });
    return (
      (second.scheduledStart!.getTime() - first.scheduledEnd!.getTime()) /
      60_000
    );
  };

  it("grows and shrinks with the setting", async () => {
    const wide = await gapAfter(60);
    const none = await gapAfter(0);
    expect(wide).toBeGreaterThanOrEqual(60);
    // What stays is the recovery time of a 30-minute task, on the grid.
    expect(none).toBeLessThanOrEqual(15);
  });
});
