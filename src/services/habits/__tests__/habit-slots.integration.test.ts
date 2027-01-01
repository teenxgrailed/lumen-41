import { NextRequest } from "next/server";

import { DELETE, PATCH } from "@/app/api/habits/[id]/route";
import { POST } from "@/app/api/habits/route";
import { PUT as PUT_TASK } from "@/app/api/tasks/[id]/route";
import { setHabitCompletionToday } from "@/services/habits/habit-service";
import { runHabitSlotSweep } from "@/services/habits/slots";
import { generateProactiveNudges } from "@/services/nudges/proactive-assist";
import { scheduleAllTasksForUserDetailed } from "@/services/scheduling/TaskSchedulingService";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { ensureNewAccountDefaults } from "@/lib/auth/new-account-defaults";
import type { WorkspaceAccess } from "@/lib/auth/workspace-auth";
import { formatInTimeZone, fromZonedTime } from "@/lib/date-utils";
import { canAutoScheduleMore } from "@/lib/entitlements";
import { HABIT_SLOTS } from "@/lib/feature-flags-keys";
import { PLAN_LIMITS } from "@/lib/plan-limits";
import { prisma } from "@/lib/prisma";
import { enqueueReschedule } from "@/lib/queue/enqueue";
import { deleteTaskBlockEvent } from "@/lib/task-block-push";

/**
 * A habit holds its place in the plan, on real Postgres with the real routes
 * and the real scheduler; and with `habit_slots` off nothing at all happens.
 * Run with SCHEDULING_INTEGRATION=1 and a migrated database.
 */
const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/lib/queue/enqueue", () => ({
  isQueueConfigured: () => false,
  enqueueReschedule: jest.fn(async () => null),
}));
jest.mock("@/lib/task-block-push", () => ({
  ...jest.requireActual("@/lib/task-block-push"),
  schedulePushTaskBlock: jest.fn(),
  deleteTaskBlockEvent: jest.fn(async () => undefined),
}));
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEvent: jest.fn(async () => undefined),
  publishRealtimeEventSafe: jest.fn(async () => undefined),
}));

const MON = "2027-03-08";
const TUE = "2027-03-09";
const WED = "2027-03-10";
const THU = "2027-03-11";
const FRI = "2027-03-12";
const SAT = "2027-03-13";
const SUN = "2027-03-14";
const WEEK = [MON, TUE, WED, THU, FRI, SAT, SUN];
const NEXT_MON = "2027-03-15";

describeIntegration.each([
  "Europe/Zurich",
  "America/New_York",
  "UTC",
  "Pacific/Auckland",
])("a habit's place in the plan, %s", (tz) => {
  let userId: string;
  let workspaceId: string;
  let workspace: WorkspaceAccess;

  const clock = (day: string, time: string) =>
    jest.useFakeTimers({
      now: fromZonedTime(`${day}T${time}:00`, tz),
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
  const flag = async (on: boolean) => {
    await prisma.featureFlag.upsert({
      where: { key: HABIT_SLOTS },
      create: { key: HABIT_SLOTS, enabled: false },
      update: {},
    });
    await prisma.featureFlagOverride.upsert({
      where: { flagKey_userId: { flagKey: HABIT_SLOTS, userId } },
      create: { flagKey: HABIT_SLOTS, userId, enabled: on },
      update: { enabled: on },
    });
  };
  const account = async () => {
    const user = await prisma.user.create({
      data: { email: `slot.${process.pid}.${Math.random()}@example.test` },
      select: { id: true },
    });
    const space = await prisma.workspace.create({
      data: {
        name: "Personal",
        kind: WorkspaceKind.PERSONAL,
        personalOwnerId: user.id,
        members: { create: { userId: user.id, role: WorkspaceRole.OWNER } },
      },
      select: { id: true },
    });
    await ensureNewAccountDefaults(user.id);
    await prisma.userSettings.update({
      where: { userId: user.id },
      data: { timeZone: tz, weekStartDay: "monday" },
    });
    return { userId: user.id, workspaceId: space.id };
  };
  const clear = async (id: string) => {
    await prisma.task.deleteMany({ where: { userId: id } });
    await prisma.habit.deleteMany({ where: { userId: id } });
  };

  beforeAll(async () => {
    ({ userId, workspaceId } = await account());
    workspace = {
      enabled: true,
      workspaceId,
      workspaceKind: WorkspaceKind.PERSONAL,
      role: WorkspaceRole.OWNER,
      dataScope: { mode: "workspace", workspaceId },
    };
    jest
      .mocked(authenticateRequest)
      .mockResolvedValue({ userId, workspace } as never);
  });
  beforeEach(async () => {
    await clear(userId);
    clock(MON, "08:00");
    await prisma.user.update({
      where: { id: userId },
      data: { lastActiveAt: new Date() },
    });
    await prisma.userSettings.update({
      where: { userId },
      data: { timeZone: tz, prefs: {} },
    });
    await flag(true);
    jest.mocked(enqueueReschedule).mockClear();
  });
  afterEach(() => jest.useRealTimers());
  afterAll(async () => {
    await clear(userId);
    await prisma.workspace.deleteMany({ where: { personalOwnerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.featureFlag.deleteMany({ where: { key: HABIT_SLOTS } });
  });

  const request = (method: string, body?: unknown) =>
    new NextRequest("http://localhost:3000/api/habits", {
      method,
      headers: { "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const on = (id: string) => ({ params: Promise.resolve({ id }) });
  const create = async (habit: object = {}) => {
    const response = await POST(
      request("POST", {
        title: "Gym",
        targetOccurrencesPerWeek: 7,
        estimatedMinutes: 45,
        ...habit,
      })
    );
    expect(response?.status).toBe(201);
    return ((await response!.json()) as { habit: { id: string } }).habit.id;
  };
  const patch = async (id: string, body: object) => {
    const response = await PATCH(request("PATCH", body), on(id));
    expect(response?.status).toBe(200);
  };
  const run = () => scheduleAllTasksForUserDetailed(userId, {});
  const rows = (where: object = {}) =>
    prisma.task.findMany({
      where: { userId, habitId: { not: null }, isArchived: false, ...where },
      orderBy: [{ habitOccurrenceAt: "asc" }, { id: "asc" }],
    });
  const stamp = (date: Date | null) =>
    date && formatInTimeZone(date, tz, "yyyy-MM-dd HH:mm");
  const day = (date: Date | null) =>
    date && formatInTimeZone(date, tz, "yyyy-MM-dd");
  const days = async () => (await rows()).map((r) => day(r.habitOccurrenceAt));
  const hours = async () => (await rows()).map((r) => stamp(r.scheduledStart));
  const typed = (title: string, extra: object = {}) =>
    prisma.task.create({
      data: {
        title,
        status: "todo",
        userId,
        assigneeId: userId,
        workspaceId,
        estimatedMinutes: 30,
        isAutoScheduled: true,
        ...extra,
      },
    });

  it("off: no route, tick or sweep makes, changes or removes anything", async () => {
    await flag(false);
    // As the setup leaves them: a habit with its first days.
    const first = await prisma.habit.create({
      data: { userId, workspaceId, title: "Read", estimatedMinutes: 30 },
    });
    const at = (key: string) => fromZonedTime(`${key}T00:00:00`, tz);
    for (const [from, to] of [
      ["2027-03-06", "2027-03-07"],
      [MON, TUE],
      [WED, THU],
    ])
      await typed("Read", {
        source: "onboarding",
        habitId: first.id,
        habitOccurrenceAt: at(from),
        availableFrom: at(from),
        deadline: at(to),
      });
    const before = await prisma.task.findMany({ where: { userId } });

    const id = await create({ at: "18:00" });
    for (const habitId of [id, first.id]) {
      await patch(habitId, { at: "19:00", estimatedMinutes: 20, title: "Run" });
      for (const completed of [true, false, true])
        await setHabitCompletionToday({
          userId,
          workspace,
          habitId,
          completed,
        });
      await patch(habitId, { isActive: false });
      expect((await DELETE(request("DELETE"), on(habitId)))?.status).toBe(204);
      await patch(habitId, { archived: false });
    }
    expect(await runHabitSlotSweep()).toMatchObject({ missed: 0, people: 0 });

    expect(await prisma.task.findMany({ where: { userId } })).toEqual(before);
    expect(enqueueReschedule).not.toHaveBeenCalled();

    // And a ticked day is no tick of the habit.
    await prisma.habitCompletion.deleteMany({ where: { habitId: first.id } });
    await PUT_TASK(request("PUT", { status: "completed" }), on(before[1].id));
    expect(
      await prisma.habitCompletion.count({ where: { habitId: first.id } })
    ).toBe(0);
  });

  it("stands at its own time for seven days, and no run moves it", async () => {
    await create({ at: "10:00" });
    const expected = WEEK.map((d) => `${d} 10:00`);
    expect(await hours()).toEqual(expected);
    expect(enqueueReschedule).toHaveBeenCalledWith(userId);

    for (let i = 0; i < 14; i++) await typed(`Task ${i}`);
    await run();
    await run();
    expect(await hours()).toEqual(expected);
    // The day is planned around it.
    const others = await prisma.task.findMany({
      where: { userId, habitId: null, scheduledStart: { not: null } },
    });
    expect(others.length).toBe(14);
    for (const habit of await rows())
      for (const task of others)
        expect(
          task.scheduledStart! < habit.scheduledEnd! &&
            task.scheduledEnd! > habit.scheduledStart!
        ).toBe(false);
    expect(
      await prisma.taskReminder.count({ where: { task: { userId } } })
    ).toBe(0);
  });

  it("never makes a place in the past", async () => {
    clock(MON, "19:00");
    await create({ at: "18:00" });
    expect(await days()).toEqual(WEEK.slice(1));
  });

  it("without a time it is placed on its own day or not at all", async () => {
    await create({ daysOfWeek: [1, 2, 6] });
    // Tuesday is full, and nobody works on Saturday.
    await prisma.task.create({
      data: {
        title: "Workshop",
        status: "todo",
        userId,
        assigneeId: userId,
        workspaceId,
        scheduledStart: fromZonedTime(`${TUE}T07:00:00`, tz),
        scheduledEnd: fromZonedTime(`${TUE}T22:00:00`, tz),
        scheduleLocked: true,
      },
    });
    const { scheduleResult } = await run();
    expect(
      (await rows()).map((r) => [
        day(r.habitOccurrenceAt),
        day(r.scheduledStart),
        r.noSlot,
      ])
    ).toEqual([
      [MON, MON, false],
      [TUE, null, true],
      [SAT, null, true],
    ]);
    // Not "2 tasks did not fit".
    expect(scheduleResult.unscheduled).toEqual([]);

    await prisma.task.deleteMany({ where: { userId, title: "Workshop" } });
    await run();
    expect((await rows())[1]).toMatchObject({ noSlot: false });
    expect(day((await rows())[1].scheduledStart)).toBe(TUE);
  });

  it("a new time, other days and a new length move the coming days only", async () => {
    const id = await create({ at: "18:00" });
    clock(TUE, "12:00");
    const done = (await rows())[1];
    await setHabitCompletionToday({
      userId,
      workspace,
      habitId: id,
      completed: true,
    });
    const before = await prisma.task.findMany({
      where: { userId, habitOccurrenceAt: { lte: done.habitOccurrenceAt! } },
      orderBy: { habitOccurrenceAt: "asc" },
    });
    expect(before[1]).toMatchObject({ id: done.id, status: "completed" });

    await patch(id, { at: "07:30", daysOfWeek: [3, 5] });
    expect(await hours()).toEqual([
      `${MON} 18:00`,
      `${TUE} 18:00`,
      `${WED} 07:30`,
      `${FRI} 07:30`,
    ]);

    // One day moved by hand keeps its hour when only the length changes.
    const friday = (await rows())[3];
    await prisma.task.update({
      where: { id: friday.id },
      data: {
        scheduledStart: fromZonedTime(`${FRI}T20:00:00`, tz),
        scheduledEnd: fromZonedTime(`${FRI}T20:45:00`, tz),
      },
    });
    await patch(id, { estimatedMinutes: 60 });
    expect(
      (await rows())
        .slice(2)
        .map((r) => [stamp(r.scheduledStart), stamp(r.scheduledEnd)])
    ).toEqual([
      [`${WED} 07:30`, `${WED} 08:30`],
      [`${FRI} 20:00`, `${FRI} 21:00`],
    ]);

    const project = await prisma.project.create({
      data: { name: "Health", userId, workspaceId, status: "active" },
    });
    await patch(id, { projectId: project.id, title: "Weights" });
    expect((await rows()).map((r) => [r.title, r.projectId])).toEqual([
      ["Gym", null],
      ["Gym", null],
      ["Weights", project.id],
      ["Weights", project.id],
    ]);

    // Without a time it is the scheduler's again.
    await patch(id, { at: null });
    expect((await rows())[2]).toMatchObject({
      scheduledStart: null,
      scheduleLocked: false,
      isAutoScheduled: true,
    });
    // Monday and the done Tuesday are exactly as they were.
    expect(
      await prisma.task.findMany({
        where: { userId, habitOccurrenceAt: { lte: done.habitOccurrenceAt! } },
        orderBy: { habitOccurrenceAt: "asc" },
      })
    ).toEqual(before);
    await prisma.task.deleteMany({ where: { userId } });
    await prisma.habit.deleteMany({ where: { userId } });
    await prisma.project.deleteMany({ where: { userId } });
  });

  it("an earlier time today takes today's place away, a title does not", async () => {
    const id = await create({ at: "18:00" });
    clock(MON, "19:00");
    await patch(id, { title: "Weights" });
    expect((await hours())[0]).toBe(`${MON} 18:00`);
    clock(MON, "12:00");
    await patch(id, { at: "09:00" });
    expect(await days()).toEqual(WEEK.slice(1));
  });

  it("paused, archived, restored; a habit to quit holds nothing", async () => {
    const id = await create({ at: "18:00" });
    await prisma.task.updateMany({
      where: {
        userId,
        habitOccurrenceAt: fromZonedTime(`${MON}T00:00:00`, tz),
      },
      data: { status: "completed" },
    });
    await patch(id, { isActive: false });
    expect(await days()).toEqual([MON]);
    await patch(id, { isActive: true });
    expect(await days()).toEqual(WEEK);
    await DELETE(request("DELETE"), on(id));
    expect(await days()).toEqual([MON]);
    await patch(id, { archived: false });
    expect(await days()).toEqual(WEEK);

    await prisma.habit.update({ where: { id }, data: { kind: "QUIT" } });
    await patch(id, { title: "Smoking" });
    expect(await days()).toEqual([MON]);
  });

  it("what a person put into a day outlives a pause and other days", async () => {
    const id = await create({ at: "18:00" });
    const [, tuesday, wednesday, thursday] = await rows();
    await prisma.task.update({
      where: { id: tuesday.id },
      data: {
        description: "Bring the belt",
        parts: { create: { title: "Squats", position: 0 } },
      },
    });
    await prisma.task.update({
      where: { id: wednesday.id },
      data: { title: "Gym with Tom" },
    });
    // Put away by the person: not the habit's to bring back.
    await prisma.task.update({
      where: { id: thursday.id },
      data: {
        isArchived: true,
        archivedAt: new Date(),
        scheduledStart: null,
        scheduledEnd: null,
        scheduleLocked: false,
      },
    });
    const without = WEEK.filter((d) => d !== THU);
    const kept = async () => ({
      tuesday: await prisma.task.findUnique({
        where: { id: tuesday.id },
        include: { parts: true },
      }),
      wednesday: await prisma.task.findUnique({ where: { id: wednesday.id } }),
    });

    await patch(id, { isActive: false });
    expect(await days()).toEqual([]);
    await run();
    expect(
      await rows({ isArchived: true, scheduledStart: { not: null } })
    ).toEqual([]);
    // Renamed while paused: the day with the person's own name keeps it.
    await patch(id, { title: "Weights", at: "19:00" });
    expect(await days()).toEqual([]);
    await patch(id, { isActive: true });
    await runHabitSlotSweep();
    expect(await hours()).toEqual(without.map((d) => `${d} 19:00`));
    expect((await rows()).map((r) => r.title)).toEqual([
      "Weights",
      "Weights",
      "Gym with Tom",
      "Weights",
      "Weights",
      "Weights",
    ]);
    expect(await kept()).toMatchObject({
      tuesday: { description: "Bring the belt", parts: [{ title: "Squats" }] },
      wednesday: { title: "Gym with Tom" },
    });

    await patch(id, { daysOfWeek: [1] });
    expect(await days()).toEqual([MON]);
    await patch(id, { daysOfWeek: [], description: "An hour" });
    expect(await days()).toEqual(without);
    expect(await kept()).toMatchObject({
      tuesday: { description: "Bring the belt", parts: [{ title: "Squats" }] },
      wednesday: { title: "Gym with Tom", description: "An hour" },
    });
    expect(
      (await rows()).every((r) => r.scheduleLocked && r.hardDeadline)
    ).toBe(true);
  });

  it("the days go on, once each, and a missed day leaves no debt", async () => {
    await create({ at: "18:00" });
    await create({ title: "Read" });
    await run();
    clock(TUE, "00:20");
    await runHabitSlotSweep();
    const all = await rows();
    expect(
      all.filter((r) => r.title === "Gym").map((r) => day(r.habitOccurrenceAt))
    ).toEqual([...WEEK.slice(1), NEXT_MON]);
    expect(all).toHaveLength(14);
    // Archived, not deleted; and nowhere else in the week.
    expect(
      await prisma.task.count({
        where: { userId, isArchived: true, scheduledStart: null },
      })
    ).toBe(2);

    jest.mocked(enqueueReschedule).mockClear();
    await Promise.all([runHabitSlotSweep(), runHabitSlotSweep()]);
    expect(await rows()).toEqual(all);
    expect(enqueueReschedule).not.toHaveBeenCalled();
  });

  it("a day the person deleted or moved by hand is left to them", async () => {
    await create({ at: "18:00" });
    const [monday, tuesday] = await rows();
    await prisma.task.update({
      where: { id: tuesday.id },
      data: { trashedAt: new Date() },
    });
    await prisma.task.update({
      where: { id: monday.id },
      data: {
        scheduledStart: fromZonedTime(`${WED}T12:00:00`, tz),
        scheduledEnd: fromZonedTime(`${WED}T12:45:00`, tz),
      },
    });
    clock(TUE, "09:00");
    await runHabitSlotSweep();
    const now = await rows();
    expect(now.find((r) => r.id === monday.id)).toMatchObject({
      isArchived: false,
    });
    expect(now.filter((r) => day(r.habitOccurrenceAt) === TUE)).toHaveLength(1);
  });

  it("tops up only people seen in 14 days; one failing does not stop the rest", async () => {
    await create({ at: "18:00" });
    const other = await account();
    const broken = await account();
    for (const person of [other, broken]) {
      await prisma.featureFlagOverride.create({
        data: { flagKey: HABIT_SLOTS, userId: person.userId, enabled: true },
      });
      await prisma.habit.create({
        data: { ...person, title: "Walk", at: "12:00" },
      });
      await prisma.user.update({
        where: { id: person.userId },
        data: { lastActiveAt: new Date() },
      });
    }
    await prisma.user.update({
      where: { id: userId },
      data: { lastActiveAt: fromZonedTime("2027-02-20T12:00:00", tz) },
    });
    clock(TUE, "09:00");
    const settings = jest
      .spyOn(prisma.userSettings, "findUnique")
      .mockImplementation(((args: { where: { userId: string } }) => {
        if (args.where.userId === broken.userId) throw new Error("broken");
        return prisma.userSettings.findFirst(args as never);
      }) as never);
    try {
      expect(await runHabitSlotSweep()).toMatchObject({ people: 1, failed: 1 });
    } finally {
      settings.mockRestore();
    }
    expect(await prisma.task.count({ where: { userId: other.userId } })).toBe(
      7
    );
    // Away for more than two weeks: Monday is closed, no new day is made.
    expect(await days()).toEqual(WEEK.slice(1));
    for (const person of [other, broken]) {
      await clear(person.userId);
      await prisma.workspace.deleteMany({
        where: { personalOwnerId: person.userId },
      });
      await prisma.user.delete({ where: { id: person.userId } });
    }
  });

  it("does not use up Free's planned tasks", async () => {
    const limit = PLAN_LIMITS.FREE.autoScheduledTasks!;
    await create();
    await run();
    expect(await canAutoScheduleMore(userId)).toMatchObject({ used: 0 });
    for (let i = 0; i <= limit; i++)
      await typed(`Task ${i}`, { estimatedMinutes: 15 });
    await run();
    await run();
    expect(
      await prisma.task.count({
        where: { userId, habitId: null, scheduledStart: { not: null } },
      })
    ).toBe(limit);
    expect((await hours()).filter(Boolean)).toHaveLength(5);
  });

  it('"Just the day": only a habit with a time of its own gets an hour', async () => {
    await prisma.userSettings.update({
      where: { userId },
      data: { prefs: { newTasks: "day" } },
    });
    await create({ title: "Read" });
    await create({ at: "18:00" });
    await runHabitSlotSweep();
    await run();
    expect(new Set((await rows()).map((r) => r.title))).toEqual(
      new Set(["Gym"])
    );
  });

  it("a tick on the habit ticks its place, and the other way round", async () => {
    const habitId = await create({ at: "18:00" });
    const today = async () => (await rows())[0];
    const tick = (completed: boolean) =>
      setHabitCompletionToday({ userId, workspace, habitId, completed });
    const kept = () => prisma.habitCompletion.count({ where: { habitId } });

    await tick(true);
    expect(await today()).toMatchObject({ status: "completed" });
    await tick(false);
    expect(await today()).toMatchObject({ status: "todo", completedAt: null });

    const { id } = await today();
    for (const [status, count] of [
      ["completed", 1],
      ["todo", 0],
    ] as const) {
      const response = await PUT_TASK(request("PUT", { status }), on(id));
      expect(response?.status).toBe(200);
      expect(await kept()).toBe(count);
    }
    // Ticked before its place was made: that day gets none.
    await prisma.task.deleteMany({ where: { userId } });
    await tick(true);
    await runHabitSlotSweep();
    expect(await days()).toEqual(WEEK.slice(1));
  });

  it("gets no nudge as a task: the habit has its own reminder", async () => {
    await prisma.subscription.create({
      data: { userId, plan: "PRO", status: "ACTIVE" },
    });
    await create({ at: "10:00" });
    await typed("Report", {
      scheduledStart: fromZonedTime(`${MON}T10:00:00`, tz),
      scheduledEnd: fromZonedTime(`${MON}T10:30:00`, tz),
      scheduleLocked: true,
    });
    clock(MON, "12:00");
    await generateProactiveNudges(new Date());
    const nudges = await prisma.proactiveNudge.findMany({
      where: { userId, taskId: { not: null } },
      select: { title: true },
    });
    expect(nudges).toEqual([{ title: "Report" }]);
    await prisma.subscription.deleteMany({ where: { userId } });
  });

  it("has one event in the person's own calendar, moved or taken away with it", async () => {
    const id = await create({ at: "18:00", daysOfWeek: [2, 3] });
    for (const row of await rows())
      await prisma.task.update({
        where: { id: row.id },
        data: { blockEventId: `event-${row.id}`, blockFeedId: "feed" },
      });
    const [tuesday, wednesday] = await rows();
    jest.mocked(deleteTaskBlockEvent).mockClear();
    await patch(id, { at: "19:00", daysOfWeek: [3] });
    expect(await rows()).toEqual([
      expect.objectContaining({
        id: wednesday.id,
        blockEventId: `event-${wednesday.id}`,
        blockDirty: true,
      }),
    ]);
    expect(jest.mocked(deleteTaskBlockEvent).mock.calls).toEqual([
      [userId, `event-${tuesday.id}`, "feed"],
    ]);
  });

  it("gets no second place on a day after a move to another zone", async () => {
    await create({ at: "18:00" });
    await prisma.userSettings.update({
      where: { userId },
      data: { timeZone: tz === "UTC" ? "Europe/Kyiv" : "UTC" },
    });
    clock(MON, "12:30");
    await runHabitSlotSweep();
    expect((await rows()).length).toBe(7);
  });
});
