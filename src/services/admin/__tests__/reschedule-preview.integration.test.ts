/**
 * The reschedule dry run against PostgreSQL: it counts what the real run then
 * does, and writes nothing. Runs with SCHEDULING_INTEGRATION=1.
 */
import {
  planScheduleForUser,
  scheduleAllTasksForUser,
} from "@/services/scheduling/TaskSchedulingService";

import { addDays, newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

import {
  type Rerun,
  countRerun,
  getAdminReschedulePreview,
} from "../reschedule-preview";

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
const PREFIX = "reschedule-preview-";
const WRITES = /^(create|update|delete|upsert|executeRaw)/;

describeIntegration("reschedule preview with PostgreSQL", () => {
  const written: string[] = [];
  let recording = false;
  let id = "";

  beforeAll(async () => {
    prisma.$use(async (params, next) => {
      if (recording && WRITES.test(params.action)) {
        written.push(`${params.model}.${params.action}`);
      }
      return next(params);
    });
    id = `${PREFIX}${Date.now()}`;
    // Not `.test`: that marks our own accounts, which the sums leave out.
    await prisma.user.create({
      data: {
        id,
        email: `${id}@people.dev`,
        userSettings: { create: { timeZone: "Asia/Tokyo" } },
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
    const task = (title: string, data: object = {}) =>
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
    await task("never placed");
    const old = addDays(newDate(), -2);
    await task("missed", {
      scheduledStart: old,
      scheduledEnd: new Date(old.getTime() + 3_600_000),
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { startsWith: PREFIX } } });
    await prisma.$disconnect();
  });

  it("sums the moves and writes nothing", async () => {
    const others = (
      await prisma.user.findMany({
        where: { id: { not: id } },
        select: { id: true },
      })
    ).map((user) => user.id);
    const rows = () =>
      prisma.task.findMany({ where: { userId: id }, orderBy: { id: "asc" } });
    const before = await rows();

    recording = true;
    const preview = await getAdminReschedulePreview({ exclude: others });
    recording = false;

    expect(written).toEqual([]);
    expect(await rows()).toEqual(before);
    expect(preview.people).toEqual({
      total: 1,
      planned: 1,
      withChanges: 1,
      failed: 0,
    });
    expect(preview.tasks).toMatchObject({
      considered: 2,
      gained: 1,
      lost: 0,
      moved: { withinHour: 0, sameDay: 0, otherDay: 1 },
    });
  });

  it("checks stability inside working hours, whatever the clock says", async () => {
    const others = (
      await prisma.user.findMany({
        where: { id: { not: id } },
        select: { id: true },
      })
    ).map((user) => user.id);
    await prisma.user.update({
      where: { id },
      data: { lastActiveAt: newDate() },
    });
    const { stability } = await getAdminReschedulePreview({ exclude: others });
    for (const later of [
      stability.afterWorkingHour,
      stability.afterWorkingDay,
    ]) {
      expect(later.people).toBe(1);
      expect(later.missed).toBeGreaterThan(0);
      expect(later.auto.movedAgain).toBe(0);
      expect(later.autoMovedBecause).toEqual({});
    }
    // The press lays the one still ahead out again: the check is not empty.
    expect(stability.afterWorkingHour.button.movedAgain).toBeGreaterThan(0);
  });

  it("writes nothing even when the plan limit cuts tasks", async () => {
    // Free plans a limited number a month; the run takes the rest's time
    // away, the one write it makes before it plans.
    const workspace = await prisma.workspace.findFirstOrThrow({
      where: { personalOwnerId: id },
    });
    const start = addDays(newDate(), 1);
    await prisma.task.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({
        title: `extra ${i}`,
        status: "todo",
        userId: id,
        assigneeId: id,
        workspaceId: workspace.id,
        isAutoScheduled: true,
        duration: 30,
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + 1_800_000),
      })),
    });
    written.length = 0;
    recording = true;
    const plan = await planScheduleForUser(id);
    recording = false;
    expect(plan.cutIds.length).toBeGreaterThan(0);
    expect(written).toEqual([]);
  });

  it("predicts the run after a written one, and shows what an hour moves", async () => {
    const other = `${PREFIX}again-${Date.now()}`;
    await prisma.user.create({
      data: {
        id: other,
        email: `${other}@people.dev`,
        userSettings: { create: { timeZone: "UTC" } },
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
      data: { name: "p", kind: "PERSONAL", personalOwnerId: other },
    });
    // More than Free plans in a month, so the limit is part of both plans.
    await prisma.task.createMany({
      data: Array.from({ length: 15 }, (_, i) => ({
        title: `task ${i}`,
        status: "todo",
        userId: other,
        assigneeId: other,
        workspaceId: workspace.id,
        isAutoScheduled: true,
        duration: 60,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
      })),
    });
    // Meetings: timed blocks pinned by hand hold their time.
    const tomorrow = addDays(newDate(), 1).toISOString().slice(0, 10);
    for (const hour of ["10", "13", "15"]) {
      const start = new Date(`${tomorrow}T${hour}:00:00.000Z`);
      await prisma.task.create({
        data: {
          title: `meeting ${hour}`,
          status: "todo",
          userId: other,
          assigneeId: other,
          workspaceId: workspace.id,
          scheduledStart: start,
          scheduledEnd: new Date(start.getTime() + 3_600_000),
        },
      });
    }

    // Moments well ahead of the clock, in and out of work hours.
    const day = addDays(newDate(), 2).toISOString().slice(0, 10);
    const morning = new Date(`${day}T10:00:00.000Z`);
    const hourOn = new Date(morning.getTime() + 3_600_000);
    const first = await planScheduleForUser(other);
    const assume = {
      movableIds: first.movableIds,
      cutIds: first.cutIds,
      blocks: first.result.blocks,
      at: first.now,
    };
    const predicted = await planScheduleForUser(other, {
      now: morning,
      assume,
    });
    await scheduleAllTasksForUser(other);
    const real = await planScheduleForUser(other, { now: morning });
    const times = (plan: typeof real) =>
      plan.result.blocks
        .map((block) => `${block.taskId} ${block.start.toISOString()}`)
        .sort();
    expect(times(predicted)).toEqual(times(real));
    expect([...predicted.cutIds].sort()).toEqual([...real.cutIds].sort());

    // The same moment twice moves nothing.
    const written = {
      movableIds: real.movableIds,
      cutIds: real.cutIds,
      blocks: real.result.blocks,
      at: real.now,
    };
    const same: Rerun = { checked: 0, movedAgain: 0 };
    countRerun(
      same,
      real,
      await planScheduleForUser(other, { now: morning, assume: written })
    );
    expect(same.checked).toBeGreaterThan(0);
    expect(same.movedAgain).toBe(0);

    // An hour later the engine packs everything again from the new moment, so
    // tasks whose time has not come move too. This states what it does today.
    const ahead: Rerun = { checked: 0, movedAgain: 0 };
    countRerun(
      ahead,
      real,
      await planScheduleForUser(other, { now: hourOn, assume: written }),
      hourOn
    );
    expect(ahead.checked).toBeGreaterThan(0);
    expect(ahead.movedAgain).toBeGreaterThan(0);
  });
});
