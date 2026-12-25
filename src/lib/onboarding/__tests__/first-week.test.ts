/**
 * A first week starts from the nearest working time the person has left, not
 * from next Monday: otherwise the week they land on is empty. An account that
 * ran the flow before, or already has tasks, is planned as it always was.
 */
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import type { WorkspaceAccess } from "@/lib/auth/workspace-auth";
import { prisma } from "@/lib/prisma";

import { startingAnswers } from "../answers";
import { firstPlanDay, planWeek } from "../plan";
import { commitOnboarding, isFirstWeek } from "../server";

jest.mock("@/lib/activation-events", () => ({ recordActivation: jest.fn() }));
jest.mock("@/lib/logger", () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));
jest.mock("@/lib/entitlements", () => ({
  canCreateHabit: jest.fn(async () => ({ allowed: true, remaining: 5 })),
}));
jest.mock("@/lib/work-week-server", () => ({ saveWeekHours: jest.fn() }));
jest.mock("@/lib/work-schedules", () => ({
  ensureDefaultWorkSchedule: jest.fn(async () => ({ id: "sched-1" })),
}));
jest.mock("@/services/ops", () => ({ runOp: jest.fn() }));
jest.mock("@/services/scheduling/TaskSchedulingService", () => ({
  scheduleAllTasksForUserDetailed: jest.fn(),
}));
jest.mock("@/lib/prisma", () => {
  const delegate = () => ({
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    createMany: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    upsert: jest.fn(),
    deleteMany: jest.fn(),
  });
  return {
    prisma: {
      user: delegate(),
      task: delegate(),
      userSettings: delegate(),
      autoScheduleSettings: delegate(),
      calendarFeed: delegate(),
      schedulingPreferences: delegate(),
      notificationSettings: delegate(),
      project: delegate(),
      habit: delegate(),
      workSchedule: delegate(),
      taskReminder: delegate(),
    },
  };
});

const TZ = "Europe/Berlin";
/* Friday 23 Oct 2026. Berlin is UTC+2; the default hours are 9 to 18. */
const FRIDAY_2PM = new Date("2026-10-23T12:00:00Z");
const FRIDAY_END = new Date("2026-10-23T15:45:00Z");
const SUNDAY_NIGHT = new Date("2026-10-25T21:00:00Z");

const day = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);

const preview = (now: Date, fromNow = true) =>
  planWeek({
    answers: startingAnswers(),
    events: null,
    timeZone: TZ,
    now,
    fromNow,
  });

describe("the first day of a first week", () => {
  it.each([
    ["Friday afternoon is today", FRIDAY_2PM, "2026-10-23"],
    ["with the day nearly over it is tomorrow", FRIDAY_END, "2026-10-24"],
    ["on Sunday night it is Monday", SUNDAY_NIGHT, "2026-10-26"],
  ])("%s", (_name, now, expected) => {
    expect(day(firstPlanDay(startingAnswers(), now, TZ))).toBe(expected);
  });
});

describe("planWeek from now", () => {
  it("starts with today's remaining hours and loses no repeat", () => {
    const plan = preview(FRIDAY_2PM);
    expect(plan.weekStart).toBe("2026-10-23");
    expect(plan.days[0]).toMatchObject({ day: 4, n: 23 });
    expect(plan.days.map((d) => d.n)).toEqual([23, 24, 25, 26, 27, 28, 29]);
    const todays = plan.placed.filter((p) => p.day === 4);
    expect(todays.length).toBeGreaterThan(0);
    expect(Math.min(...todays.map((p) => p.start))).toBeGreaterThanOrEqual(14);
    expect(plan.placed[0].day).toBe(4);
    const whole = preview(FRIDAY_2PM, false);
    expect(plan.stats.instances).toBe(whole.stats.instances);
    for (const t of plan.tasks) {
      expect(t.slots).toHaveLength(t.targets.length);
      /* A repeat keeps its preferred part although today's has passed. */
      if (t.habit)
        expect(t.part).toBe(whole.tasks.find((w) => w.id === t.id)!.part);
    }
  });

  it('"Plan it differently" still moves the one-off tasks', () => {
    const oneOffs = (seed: number) =>
      planWeek({
        answers: startingAnswers(),
        events: null,
        timeZone: TZ,
        now: FRIDAY_2PM,
        fromNow: true,
        seed,
      })
        .tasks.filter((t) => !t.habit)
        .map((t) => t.targets);
    expect(oneOffs(1)).not.toEqual(oneOffs(0));
  });

  it("without the flag it is still next Monday", () => {
    const plan = preview(FRIDAY_2PM, false);
    expect(plan.weekStart).toBe("2026-10-26");
    for (const t of plan.tasks)
      expect(t.slots.map((s) => s.offset)).toEqual(t.targets);
  });
});

const workspace: WorkspaceAccess = {
  enabled: true,
  workspaceId: "ws-1",
  workspaceKind: WorkspaceKind.PERSONAL,
  role: WorkspaceRole.OWNER,
  dataScope: { mode: "workspace", workspaceId: "ws-1" },
};

const row = { id: "row-1", timeZone: TZ };

function account(over: { completedAt?: Date; ownTask?: boolean } = {}) {
  jest.clearAllMocks();
  for (const model of Object.values(
    prisma as unknown as Record<string, Record<string, jest.Mock>>
  )) {
    for (const method of Object.values(model)) method.mockResolvedValue(row);
    model.findMany.mockResolvedValue([]);
  }
  jest.mocked(prisma.user.findUnique).mockResolvedValue({
    onboardingCompletedAt: over.completedAt ?? null,
    userSettings: null,
  } as never);
  jest
    .mocked(prisma.task.findFirst)
    .mockResolvedValue((over.ownTask ? row : null) as never);
}

const commit = (now: Date) =>
  commitOnboarding({
    userId: "user-1",
    workspace,
    answers: startingAnswers(),
    timeZone: TZ,
    now,
  });

/** The days the written tasks may start from. */
const written = () =>
  jest
    .mocked(prisma.task.create)
    .mock.calls.map((c) => day(c[0].data.availableFrom as Date))
    .sort();

const scheduledOn = (...at: string[]) =>
  jest
    .mocked(prisma.task.findMany)
    .mockResolvedValue(
      at.map((s) => ({ scheduledStart: new Date(s) })) as never
    );

describe("commitOnboarding", () => {
  it("a new account gets tasks from today", async () => {
    account();
    scheduledOn("2026-10-23T13:00:00Z", "2026-10-26T07:00:00Z");
    const result = await commit(FRIDAY_2PM);
    expect(written()[0]).toBe("2026-10-23");
    expect(written().at(-1)! <= "2026-11-05").toBe(true);
    expect(result).toMatchObject({
      firstWeek: true,
      nextWeek: false,
      opensOn: null,
    });
  });

  it("opens the calendar on next week when this one holds nothing", async () => {
    account();
    scheduledOn("2026-10-26T07:00:00Z", "2026-10-27T07:00:00Z");
    const result = await commit(SUNDAY_NIGHT);
    expect(written()[0]).toBe("2026-10-26");
    expect(result).toMatchObject({ nextWeek: true, opensOn: "2026-10-26" });
  });

  it.each([
    ["ran the flow before", { completedAt: new Date("2026-01-01") }],
    ["already has a task", { ownTask: true }],
  ])("an account that %s is planned from Monday", async (_name, over) => {
    account(over);
    scheduledOn("2026-10-26T07:00:00Z");
    const result = await commit(FRIDAY_2PM);
    expect(written()[0]).toBe("2026-10-26");
    expect(result).toMatchObject({ firstWeek: false, opensOn: null });
  });

  it("does not count what an earlier unfinished run wrote", async () => {
    account();
    await isFirstWeek("user-1");
    expect(prisma.task.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: "user-1",
          isSample: false,
          OR: [{ source: null }, { source: { not: "onboarding" } }],
        },
      })
    );
  });
});
