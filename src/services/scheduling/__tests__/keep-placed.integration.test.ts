/**
 * `keepPlaced` through the service against PostgreSQL. Runs with
 * SCHEDULING_INTEGRATION=1.
 */
import {
  type SchedulePlan,
  planScheduleForUser,
  scheduleAllTasksForUser,
} from "@/services/scheduling/TaskSchedulingService";

import { addDays, fromZonedTime, newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/logger", () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;
const PREFIX = "keep-placed-";

const starts = (plan: SchedulePlan) => {
  const first = new Map<string, number>();
  for (const block of plan.result.blocks) {
    const known = first.get(block.taskId);
    if (known === undefined || block.start.getTime() < known) {
      first.set(block.taskId, block.start.getTime());
    }
  }
  return first;
};
const asRun = (plan: SchedulePlan) => ({
  movableIds: plan.movableIds,
  cutIds: plan.cutIds,
  blocks: plan.result.blocks,
  at: plan.now,
});

describeIntegration("keepPlaced with PostgreSQL", () => {
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { startsWith: PREFIX } } });
    await prisma.$disconnect();
  });

  it.each(["UTC", "Asia/Tokyo", "America/Los_Angeles"])(
    "in %s only what has to move moves",
    async (timeZone) => {
      const id = `${PREFIX}${timeZone.replace("/", "-")}-${Date.now()}`;
      await prisma.user.create({
        data: {
          id,
          email: `${id}@people.dev`,
          userSettings: { create: { timeZone } },
          autoScheduleSettings: {
            create: {
              workDays: "[0,1,2,3,4,5,6]",
              workHourStart: 9,
              workHourEnd: 17,
            },
          },
        },
      });
      const workspace = await prisma.workspace.create({
        data: { name: "p", kind: "PERSONAL", personalOwnerId: id },
      });
      const create = (title: string, data: object = {}) =>
        prisma.task.create({
          data: {
            title,
            status: "todo",
            userId: id,
            assigneeId: id,
            workspaceId: workspace.id,
            isAutoScheduled: true,
            duration: 60,
            ...data,
          },
        });
      // Within what Free plans, so the limit cuts nothing.
      for (let i = 0; i < 8; i++) await create(`task ${i}`);

      const day = addDays(newDate(), 2).toISOString().slice(0, 10);
      const now = fromZonedTime(`${day}T10:00:00`, timeZone);
      const hourOn = new Date(now.getTime() + 3_600_000);
      const first = await planScheduleForUser(id, { now });
      const assume = asRun(first);
      const again = (at: Date, keepPlaced = true) =>
        planScheduleForUser(id, { now: at, assume, keepPlaced });

      expect((await again(now)).result.blocks).toEqual([]);

      // An hour on, only what began and was over is laid out again.
      const over = first.result.blocks
        .filter((block) => block.end <= hourOn)
        .map((block) => block.taskId);
      expect([...starts(await again(hourOn)).keys()].sort()).toEqual(
        over.sort()
      );

      // The button lays everything out again.
      const pressed = starts(await again(hourOn, false));
      expect(pressed.size).toBe(8);
      expect(
        [...starts(first)].filter(([task, at]) => pressed.get(task) !== at)
          .length
      ).toBeGreaterThan(1);

      // A new meeting moves only what is under it.
      const under = first.result.blocks[3];
      const meeting = await create("meeting", {
        isAutoScheduled: false,
        scheduledStart: under.start,
        scheduledEnd: under.end,
      });
      expect([...starts(await again(now)).keys()]).toEqual([under.taskId]);
      await prisma.task.delete({ where: { id: meeting.id } });

      // A new task moves no other.
      const added = await create("new one");
      expect([...starts(await again(now)).keys()]).toEqual([added.id]);

      // A habit's day with no hour of its own: placed, then left and listed.
      const dayStart = fromZonedTime(`${day}T00:00:00`, timeZone);
      const habitDay = await create("stretch", {
        source: "habit",
        noSlot: true,
        availableFrom: dayStart,
        deadline: new Date(dayStart.getTime() + 24 * 3_600_000),
        hardDeadline: true,
        duration: 30,
      });
      const habit = () =>
        prisma.task.findUniqueOrThrow({
          where: { id: habitDay.id },
          select: { noSlot: true, scheduledStart: true },
        });
      await scheduleAllTasksForUser(id);
      const placed = await habit();
      expect(placed).toMatchObject({ noSlot: false });
      expect(placed.scheduledStart).not.toBeNull();
      await scheduleAllTasksForUser(id, { keepPlaced: true });
      await scheduleAllTasksForUser(id, { keepPlaced: true });
      expect(await habit()).toEqual(placed);

      // The written run leaves kept rows as they were.
      await scheduleAllTasksForUser(id);
      const rows = () =>
        prisma.task.findMany({
          where: { userId: id },
          select: { id: true, scheduledStart: true, lastScheduled: true },
          orderBy: { id: "asc" },
        });
      const before = await rows();
      await scheduleAllTasksForUser(id, { keepPlaced: true });
      expect(await rows()).toEqual(before);

      // An estimate the person changes moves that task alone.
      const [edited] = await prisma.task.findMany({
        where: { userId: id, scheduledStart: { gt: addDays(newDate(), 1) } },
        take: 1,
      });
      if (edited) {
        expect(edited.placedEstimate).toBe(60);
        await prisma.task.update({
          where: { id: edited.id },
          data: { duration: 45 },
        });
        const plan = await planScheduleForUser(id, { keepPlaced: true });
        expect([...starts(plan).keys()]).toEqual([edited.id]);
      }
    }
  );
});
