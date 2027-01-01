/**
 * A first week starts from the nearest working time the person has left, not
 * from next Monday: otherwise the week they land on is empty. An account that
 * ran the flow before, or already has tasks, is planned as it always was.
 */
import * as engine from "@/services/scheduling/engine";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import type { WorkspaceAccess } from "@/lib/auth/workspace-auth";
import { formatInTimeZone } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

import { type OnboardingAnswers, startingAnswers } from "../answers";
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
      $transaction: jest.fn(async (run: (tx: unknown) => unknown) =>
        run({ $executeRaw: jest.fn() })
      ),
      $executeRaw: jest.fn(),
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
    if (typeof model === "function") continue;
    for (const method of Object.values(model)) method.mockResolvedValue(row);
    model.findMany.mockResolvedValue([]);
  }
  jest.mocked(prisma.habit.findFirst).mockResolvedValue(null);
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
          OR: [
            { source: null },
            { source: { notIn: ["onboarding", "habit"] } },
          ],
        },
      })
    );
  });
});

type Habit = {
  id: string;
  title: string;
  archivedAt?: Date | null;
  isActive?: boolean;
  daysOfWeek?: number[];
  targetOccurrencesPerWeek?: number;
};
type Row = {
  title?: string;
  habitId?: string;
  habitOccurrenceAt?: Date;
  trashedAt?: Date | null;
};

/** An account whose rows survive between commits. */
function store(weekStartDay = "monday") {
  account();
  const db = {
    completedAt: null as Date | null,
    prefs: {} as Record<string, unknown>,
    habits: [] as Habit[],
    tasks: [] as Row[],
  };
  const fake = (mock: unknown, run: (args: never) => unknown) =>
    (mock as jest.Mock).mockImplementation(async (args: never) => run(args));
  fake(prisma.user.findUnique, () => ({
    onboardingCompletedAt: db.completedAt,
    userSettings: { prefs: db.prefs },
  }));
  fake(prisma.user.update, (q: { data: { onboardingCompletedAt: Date } }) => {
    db.completedAt = q.data.onboardingCompletedAt;
  });
  fake(prisma.userSettings.findUnique, () => ({
    timeZone: TZ,
    weekStartDay,
    prefs: db.prefs,
  }));
  /* `prefs = prefs || patch`, the one statement that writes them. */
  (prisma.$executeRaw as unknown as jest.Mock).mockImplementation(
    async (_sql: unknown, patch: string) => {
      db.prefs = { ...db.prefs, ...JSON.parse(patch) };
      return 1;
    }
  );
  fake(
    prisma.habit.findFirst,
    (q: { where: { title: string; id: { in: string[] } } }) =>
      db.habits.find(
        (h) =>
          h.title === q.where.title &&
          q.where.id.in.includes(h.id) &&
          !h.archivedAt &&
          h.isActive !== false
      ) ?? null
  );
  fake(prisma.habit.create, (q: { data: Omit<Habit, "id"> }) => {
    const habit = { ...q.data, id: `habit-${db.habits.length}` };
    db.habits.push(habit);
    return habit;
  });
  fake(
    prisma.habit.update,
    (q: { where: { id: string }; data: Partial<Habit> }) =>
      Object.assign(db.habits.find((h) => h.id === q.where.id)!, q.data)
  );
  fake(prisma.task.create, (q: { data: Row }) => {
    db.tasks.push(q.data);
    return { id: `task-${db.tasks.length}` };
  });
  fake(prisma.task.deleteMany, () => {
    db.tasks = [];
  });
  fake(
    prisma.task.findFirst,
    (q: {
      where: {
        habitId?: string;
        habitOccurrenceAt?: Date;
        trashedAt?: null;
      };
    }) => {
      if (q.where.habitId)
        return db.tasks.find(
          (t) =>
            t.habitId === q.where.habitId &&
            t.habitOccurrenceAt?.getTime() ===
              q.where.habitOccurrenceAt?.getTime()
        );
      /* The person has nothing of their own; onboarding's rows are there. */
      if (!("source" in q.where)) return null;
      return db.tasks.find((t) => !("trashedAt" in q.where) || !t.trashedAt);
    }
  );
  return db;
}

const commitWith = (answers: OnboardingAnswers, now = FRIDAY_2PM) =>
  commitOnboarding({
    userId: "user-1",
    workspace,
    answers,
    timeZone: TZ,
    now,
  });

describe("a commit sent twice", () => {
  it("writes once, and says the same thing again", async () => {
    const db = store();
    const first = await commit(FRIDAY_2PM);
    const rows = db.tasks.length;
    const habits = db.habits.length;
    /* The reply was lost; "Try again" after the day's hours have ended. */
    const again = await commit(FRIDAY_END);
    expect(again).toEqual(first);
    expect(again.firstWeek).toBe(true);
    expect(db.tasks).toHaveLength(rows);
    expect(db.habits).toHaveLength(habits);
    expect(prisma.task.deleteMany).toHaveBeenCalledTimes(1);
  });

  it("from two tabs at once writes once", async () => {
    const db = store();
    const [first, second] = await Promise.all([
      commit(FRIDAY_2PM),
      commit(FRIDAY_2PM),
    ]);
    expect(second).toEqual(first);
    expect(prisma.task.deleteMany).toHaveBeenCalledTimes(1);
    expect(new Set(db.habits.map((h) => h.title)).size).toBe(db.habits.length);
  });

  it("with other answers stays in the same week and doubles no habit", async () => {
    const db = store();
    await commit(FRIDAY_2PM);
    const habits = db.habits.length;
    expect(habits).toBeGreaterThan(0);
    const occurrences = () =>
      db.tasks
        .filter((t) => t.habitId)
        .map((t) => `${t.habitId}@${t.habitOccurrenceAt?.toISOString()}`);
    const result = await commitOnboarding({
      userId: "user-1",
      workspace,
      answers: { ...startingAnswers(), buffer: 0 },
      timeZone: TZ,
      now: FRIDAY_2PM,
    });
    expect(result.firstWeek).toBe(true);
    expect(db.habits).toHaveLength(habits);
    /* (habit, day) is unique in the database. */
    expect(new Set(occurrences()).size).toBe(occurrences().length);
  });

  it("is an ordinary next-week run a day later", async () => {
    store();
    await commit(FRIDAY_2PM);
    const later = new Date(FRIDAY_2PM.getTime() + 25 * 3600 * 1000);
    expect((await commit(later)).firstWeek).toBe(false);
  });
});

describe("a habit's weekdays", () => {
  const weekdays = (now: Date, fromNow: boolean) =>
    preview(now, fromNow)
      .tasks.filter((t) => t.habit)
      .map((t) => [t.title, [...t.targets].sort()]);

  it.each([
    ["twenty minutes before the day ends", new Date("2026-10-23T15:20:00Z")],
    ["twenty minutes later", new Date("2026-10-23T15:40:00Z")],
    ["confirmed the next day", new Date("2026-10-24T10:00:00Z")],
  ])("are the same %s", (_name, now) => {
    expect(weekdays(now, true)).toEqual(weekdays(FRIDAY_2PM, true));
    /* ...and the same when the account turns out not to be new. */
    expect(weekdays(now, false)).toEqual(weekdays(FRIDAY_2PM, true));
  });
});

describe("weekends off", () => {
  const answers = { ...startingAnswers(), weekends: false };

  it("late on Friday the week starts on Monday and says next week", async () => {
    expect(day(firstPlanDay(answers, FRIDAY_END, TZ))).toBe("2026-10-26");
    store();
    jest
      .mocked(prisma.task.findMany)
      .mockResolvedValue([
        { scheduledStart: new Date("2026-10-26T08:00:00Z") },
      ] as never);
    const result = await commitOnboarding({
      userId: "user-1",
      workspace,
      answers,
      timeZone: TZ,
      now: FRIDAY_END,
    });
    expect(result).toMatchObject({ nextWeek: true, opensOn: "2026-10-26" });
  });
});

describe("a week that starts on Sunday", () => {
  /* Saturday night: everything lands from Sunday on. */
  const SATURDAY_NIGHT = new Date("2026-10-24T21:00:00Z");

  it("opens on the week that holds the first tasks", async () => {
    store("sunday");
    scheduledOn("2026-10-25T09:00:00Z", "2026-10-26T08:00:00Z");
    expect(await commit(SATURDAY_NIGHT)).toMatchObject({
      nextWeek: true,
      opensOn: "2026-10-25",
      opensWeek: "2026-10-25",
    });
  });

  it("stays on this week for a Monday-first person", async () => {
    store("monday");
    scheduledOn("2026-10-25T09:00:00Z");
    expect(await commit(SATURDAY_NIGHT)).toMatchObject({
      nextWeek: false,
      opensOn: null,
      opensWeek: null,
    });
  });
});

describe("habits a commit writes", () => {
  const ownGym: OnboardingAnswers = {
    ...startingAnswers(),
    own: [
      { id: "own-gym", area: "fitness", title: "Gym", minutes: 60, rep: 3 },
    ],
  };
  const sessions = (db: ReturnType<typeof store>, title: string) =>
    db.tasks.filter((t) => t.title === title).length;

  it("writes every session of two entries with one name", async () => {
    const shown = planWeek({
      answers: ownGym,
      events: null,
      timeZone: TZ,
      now: FRIDAY_2PM,
      fromNow: true,
    });
    const planned = shown.tasks
      .filter((t) => t.title === "Gym")
      .reduce((sum, t) => sum + t.slots.length, 0);
    expect(planned).toBe(6);
    const db = store();
    await commitWith(ownGym);
    expect(sessions(db, "Gym")).toBe(planned);
    expect(db.habits.filter((h) => h.title === "Gym")).toHaveLength(2);
    /* Again with other answers: the same two habits, still six sessions. */
    await commitWith({ ...ownGym, buffer: 0 });
    expect(sessions(db, "Gym")).toBe(planned);
    expect(db.habits.filter((h) => h.title === "Gym")).toHaveLength(2);
  });

  it("leaves a habit the person made themselves alone", async () => {
    const db = store();
    db.habits.push({ id: "mine", title: "Gym", daysOfWeek: [6] });
    await commitWith(startingAnswers());
    expect(db.tasks.filter((t) => t.habitId === "mine")).toHaveLength(0);
    expect(db.habits[0]).toEqual({
      id: "mine",
      title: "Gym",
      daysOfWeek: [6],
    });
    expect(db.habits.filter((h) => h.title === "Gym")).toHaveLength(2);
  });

  it("does not wake a habit that was switched off", async () => {
    const db = store();
    await commitWith(startingAnswers());
    const gym = db.habits.find((h) => h.title === "Gym")!;
    gym.isActive = false;
    await commitWith({ ...startingAnswers(), buffer: 0 });
    expect(db.tasks.filter((t) => t.habitId === gym.id)).toHaveLength(0);
    expect(db.habits.filter((h) => h.title === "Gym")).toHaveLength(2);
  });

  it("gives a reused habit the new days and times a week", async () => {
    const db = store();
    await commitWith(startingAnswers());
    const gym = db.habits.find((h) => h.title === "Gym")!;
    const before = gym.targetOccurrencesPerWeek!;
    const pick = startingAnswers().picks.find((id) => {
      const plan = preview(FRIDAY_2PM);
      return plan.tasks.some((t) => t.id === id && t.title === "Gym");
    })!;
    await commitWith({ ...startingAnswers(), reps: { [pick]: before + 2 } });
    expect(gym.targetOccurrencesPerWeek).toBe(before + 2);
    expect(gym.daysOfWeek).toHaveLength(before + 2);
  });

  it("writes tasks again after they were all put in the trash", async () => {
    const db = store();
    const first = await commitWith(startingAnswers());
    for (const t of db.tasks) t.trashedAt = FRIDAY_2PM;
    const again = await commitWith(startingAnswers());
    expect(again.tasks).toBe(first.tasks);
    expect(db.tasks.filter((t) => !t.trashedAt)).toHaveLength(first.tasks);
  });

  it("writes its own preference keys and no others", async () => {
    const db = store();
    db.prefs = { taskView: "list" };
    await commitWith(startingAnswers());
    expect(db.prefs.taskView).toBe("list");
    for (const [, patch] of (prisma.$executeRaw as unknown as jest.Mock).mock
      .calls)
      expect(Object.keys(JSON.parse(patch))).toEqual([
        expect.stringMatching(/^onboarding(Commit|Habits)$/),
      ]);
    expect(prisma.userSettings.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ prefs: expect.anything() }),
      })
    );
  });
});

describe("a daily repeat", () => {
  /** (repeat, day) pairs used twice. */
  const doubled = (plan: ReturnType<typeof planWeek>) =>
    plan.tasks
      .filter((t) => t.habit)
      .flatMap((t) => {
        const days = plan.placed.filter((p) => p.id === t.id).map((p) => p.day);
        return days.length === new Set(days).size ? [] : [[t.title, days]];
      });

  it.each([
    ["next week", "2026-10-23T12:00:00Z", false],
    ["from Friday", "2026-10-23T12:00:00Z", true],
    ["from Friday, early", "2026-10-23T02:00:00Z", true],
    ["from Saturday", "2026-10-24T02:00:00Z", true],
  ])("sits at most once a day, %s", (_name, now, fromNow) => {
    for (const seed of [0, 1, 2]) {
      const plan = planWeek({
        answers: startingAnswers(),
        events: null,
        timeZone: "Europe/Zurich",
        now: new Date(now),
        fromNow,
        seed,
      });
      expect(doubled(plan)).toEqual([]);
      expect(plan.stats.maxRepeatPerDay).toBe(1);
    }
  });
});

describe("a first week, whenever it starts", () => {
  /* Every hour of a week, from Monday 19 Oct 2026 (Berlin is UTC+2). */
  const hours = Array.from(
    { length: 7 * 24 },
    (_, h) => new Date(Date.UTC(2026, 9, 18, 22) + h * 3600 * 1000)
  );

  it("loses no session and doubles none while another day is free", () => {
    const lost: string[] = [];
    const doubled: string[] = [];
    for (const now of hours) {
      const plan = preview(now);
      const today = plan.days[0].day;
      const startsToday = plan.weekStart === day(now);
      for (const task of plan.tasks.filter((t) => t.habit)) {
        const on = plan.placed
          .filter((p) => p.id === task.id)
          .map((p) => p.day);
        const allowed = plan.days
          .map((d) => d.day)
          .filter(
            (d) =>
              task.kind === "life" || startingAnswers().workdays.includes(d)
          );
        /* Today may have no room left; every other day has plenty. */
        const free = allowed.filter(
          (d) => !on.includes(d) && !(startsToday && d === today)
        );
        const at = `${now.toISOString()} ${task.title}`;
        /* Once today's hours have begun, today's own session with no time
           left for it waits a week. */
        const { hours, daysOff, workdays } = startingAnswers();
        const begun =
          Number(formatInTimeZone(now, TZ, "H")) >
          (workdays.includes(today) ? hours : daysOff).start;
        const waits =
          startsToday && begun && task.targets.includes(today) ? 1 : 0;
        if (on.length < task.slots.length - waits && free.length) lost.push(at);
        if (on.length > new Set(on).size && free.length) doubled.push(at);
      }
    }
    expect(lost).toEqual([]);
    expect(doubled).toEqual([]);
  });
});

describe("the preview's cost", () => {
  it("runs the engine no more than twice for more than a week can hold", () => {
    const spy = jest.spyOn(engine, "scheduleTasks");
    const answers: OnboardingAnswers = {
      ...startingAnswers(),
      own: Array.from({ length: 30 }, (_, i) => ({
        id: `own-${i}`,
        area: "fitness",
        title: `Long ${i}`,
        minutes: 240,
        rep: 5,
      })),
    };
    planWeek({
      answers,
      events: null,
      timeZone: TZ,
      now: FRIDAY_2PM,
      fromNow: true,
    });
    expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
    /* Nor does it look past the week it shows. */
    expect(spy.mock.calls[0][0].prefs.searchDays).toBeLessThanOrEqual(8);
    spy.mockRestore();
  });
});

describe("narrow weeks", () => {
  /* Monday 4 Jan 2027, 00:00 in Berlin, then every three hours for a week. */
  const starts = Array.from(
    { length: 56 },
    (_, n) => new Date(Date.UTC(2027, 0, 3, 23) + n * 3 * 3600 * 1000)
  );
  const narrow = (workdays: number[], end: number): OnboardingAnswers => ({
    ...startingAnswers(),
    weekends: false,
    workdays,
    hours: { start: 9, end },
  });
  const plan = (answers: OnboardingAnswers, now: Date, repairPasses?: number) =>
    planWeek({
      answers,
      events: null,
      timeZone: TZ,
      now,
      fromNow: true,
      repairPasses,
    });

  it.each([
    ["weekdays 9 to 12", [0, 1, 2, 3, 4], 12],
    ["weekdays 9 to 13", [0, 1, 2, 3, 4], 13],
    ["Monday to Wednesday 9 to 13", [0, 1, 2], 13],
  ])("%s: repair never leaves out more", (_name, workdays, end) => {
    const answers = narrow(workdays, end);
    const worse = starts.flatMap((now) => {
      const without = plan(answers, now, 0).left.length;
      const repaired = plan(answers, now).left.length;
      return repaired > without
        ? [`${now.toISOString()} ${repaired} > ${without}`]
        : [];
    });
    expect(worse).toEqual([]);
  });

  it("treats today as any day until its hours begin", () => {
    /* Monday 08:00: the run has no room today and Wednesday has. */
    const got = plan(
      narrow([0, 1, 2, 3, 4], 12),
      new Date("2027-01-04T07:00:00Z")
    );
    expect(got.placed.map((p) => p.title)).toContain("Run 5 km");
    expect(got.left.length).toBeLessThanOrEqual(5);
  });
});
