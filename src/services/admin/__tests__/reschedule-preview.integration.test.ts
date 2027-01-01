/**
 * The reschedule dry run against PostgreSQL: it counts what the real run then
 * does, and writes nothing. Runs with RESCHEDULE_PREVIEW_INTEGRATION=1.
 */
import {
  planScheduleForUser,
  scheduleAllTasksForUser,
} from "@/services/scheduling/TaskSchedulingService";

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
  process.env.RESCHEDULE_PREVIEW_INTEGRATION === "1" ? describe : describe.skip;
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
    const preview = await getAdminReschedulePreview(others);
    recording = false;

    expect(written).toEqual([]);
    expect(await rows()).toEqual(before);
    expect(preview.people).toEqual({ total: 1, withChanges: 1, failed: 0 });
    expect(preview.tasks).toMatchObject({
      considered: 2,
      gained: 1,
      lost: 0,
      moved: { withinHour: 0, sameDay: 0, otherDay: 1 },
    });
  });

  it("plans what the real run then writes", async () => {
    const plan = await planScheduleForUser(id);
    await scheduleAllTasksForUser(id);
    const placed = (await prisma.task.findMany({ where: { userId: id } })).map(
      (task) => task.scheduledStart
    );
    const minute = (date: Date | null) =>
      date ? Math.round(date.getTime() / 900_000) : null;
    // The engine starts from "now", so allow the quarter hour to tick over.
    const planned = plan.moves.map((move) => minute(move.after)).sort();
    placed
      .map(minute)
      .sort()
      .forEach((value, i) =>
        expect(Math.abs(value! - planned[i]!)).toBeLessThanOrEqual(1)
      );
  });
});
