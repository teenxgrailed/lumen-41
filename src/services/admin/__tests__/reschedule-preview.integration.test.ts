/**
 * The reschedule dry run against PostgreSQL: it counts what the real run then
 * does, and writes nothing. Runs with SCHEDULING_INTEGRATION=1.
 */
import { planScheduleForUser } from "@/services/scheduling/TaskSchedulingService";

import { addDays, newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

import { getAdminReschedulePreview } from "../reschedule-preview";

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
});
