import { scheduleAllTasksForUserDetailed } from "@/services/scheduling/TaskSchedulingService";
import { justTheDay } from "@/services/tasks/new-task-day";

import { ensureNewAccountDefaults } from "@/lib/auth/new-account-defaults";
import { newDate } from "@/lib/date-utils";
import { canAutoScheduleMore } from "@/lib/entitlements";
import { PLAN_LIMITS } from "@/lib/plan-limits";
import { prisma } from "@/lib/prisma";

/**
 * "Just the day" against the Free allowance on real Postgres with the real
 * scheduler: its tasks get no hour and use up none of the month's planned
 * tasks, also past the plan's number.
 * Run with SCHEDULING_INTEGRATION=1 and a migrated database.
 */
const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;

describeIntegration("Just the day and the Free allowance on Postgres", () => {
  const count = PLAN_LIMITS.FREE.autoScheduledTasks! + 3;
  let userId: string;

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: {
        email: `day.${process.pid}-${newDate().getTime()}@example.test`,
      },
      select: { id: true },
    });
    userId = user.id;
    await ensureNewAccountDefaults(userId);
    await prisma.userSettings.upsert({
      where: { userId },
      update: { prefs: { newTasks: "day" } },
      create: { userId, timeZone: "UTC", prefs: { newTasks: "day" } },
    });
  });
  afterAll(async () => {
    await prisma.task.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it("counts none of them, and the scheduler leaves them alone", async () => {
    for (let i = 0; i < count; i += 1) {
      const dayOnly = await justTheDay({ userId, minutes: 15 });
      expect(dayOnly).not.toBeNull();
      await prisma.task.create({
        data: {
          userId,
          assigneeId: userId,
          title: `day ${i}`,
          status: "todo",
          estimatedMinutes: 15,
          ...dayOnly,
        },
      });
    }

    await scheduleAllTasksForUserDetailed(userId, {});

    expect(
      await prisma.task.count({
        where: { userId, scheduledStart: { not: null } },
      })
    ).toBe(0);
    expect(
      await prisma.task.count({ where: { userId, dueDate: { not: null } } })
    ).toBe(count);
    expect(await canAutoScheduleMore(userId)).toMatchObject({ used: 0 });
  }, 120_000);
});
