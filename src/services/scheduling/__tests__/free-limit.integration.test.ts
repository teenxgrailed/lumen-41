import { scheduleAllTasksForUserDetailed } from "@/services/scheduling/TaskSchedulingService";

import { ensureNewAccountDefaults } from "@/lib/auth/new-account-defaults";
import { addDays, newDate } from "@/lib/date-utils";
import { canAutoScheduleMore } from "@/lib/entitlements";
import { PLAN_LIMITS, SETUP_TASK_SOURCE } from "@/lib/plan-limits";
import { prisma } from "@/lib/prisma";

/**
 * Free on real Postgres with the real scheduler: the month's planned tasks run
 * out at the plan's number, and what the setup planned is not among them.
 * Run with SCHEDULING_INTEGRATION=1 and a migrated database.
 */
const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;

describeIntegration("the Free allowance on Postgres", () => {
  const limit = PLAN_LIMITS.FREE.autoScheduledTasks!;
  let userId: string;

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: {
        email: `free.${process.pid}-${newDate().getTime()}@example.test`,
      },
      select: { id: true },
    });
    userId = user.id;
    await ensureNewAccountDefaults(userId);
  });
  afterAll(async () => {
    await prisma.task.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  const add = (n: number, source: string | null) =>
    prisma.task.createMany({
      data: Array.from({ length: n }, (_, i) => ({
        userId,
        assigneeId: userId,
        title: `${source ?? "typed"} ${i}`,
        status: "todo",
        source,
        isAutoScheduled: true,
        estimatedMinutes: 15,
        dueDate: addDays(newDate(), 10),
      })),
    });
  const placed = (source: string | null) =>
    prisma.task.count({
      where: { userId, source, scheduledStart: { not: null } },
    });

  it("plans the setup's tasks and the plan's number of others, no more", async () => {
    await add(6, SETUP_TASK_SOURCE);
    await add(limit + 1, null);

    await scheduleAllTasksForUserDetailed(userId, {});

    expect(await placed(SETUP_TASK_SOURCE)).toBe(6);
    expect(await placed(null)).toBe(limit);
    expect(await canAutoScheduleMore(userId)).toMatchObject({
      used: limit,
      remaining: 0,
    });

    // The next run keeps all of them where they are allowed to be.
    await scheduleAllTasksForUserDetailed(userId, {});
    expect(await placed(SETUP_TASK_SOURCE)).toBe(6);
    expect(await placed(null)).toBe(limit);
  }, 120_000);
});
