import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import type { WorkspaceAccess } from "@/lib/auth/workspace-auth";
import {
  addCalendarDays,
  formatInTimeZone,
  fromZonedTime,
  newDate,
} from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

import {
  EXAMPLE_PICKS,
  type OnboardingAnswers,
  openingAnswers,
  startingAnswers,
} from "../answers";
import { commitOnboarding, previewWeek } from "../server";

/**
 * Real Postgres (the migrations applied): the commit's lock, its one-statement
 * `prefs` merge and its "already written" check, none of which a mock runs.
 * Run with ONBOARDING_INTEGRATION=1 and DATABASE_URL / DIRECT_URL pointing at
 * a migrated database.
 */
const describeIntegration =
  process.env.ONBOARDING_INTEGRATION === "1" ? describe : describe.skip;

describeIntegration("the onboarding commit on Postgres", () => {
  const run = `${process.pid}-${newDate().getTime()}`;
  const userIds: string[] = [];
  const now = newDate();
  const answers: OnboardingAnswers = { ...startingAnswers(), name: "Sam" };
  const other: OnboardingAnswers = {
    ...answers,
    buffer: answers.buffer === 10 ? 15 : 10,
  };

  async function account(label: string) {
    const user = await prisma.user.create({
      data: { email: `onboarding.${run}.${label}@example.test` },
      select: { id: true },
    });
    userIds.push(user.id);
    const { id: workspaceId } = await prisma.workspace.create({
      data: {
        name: "Personal Workspace",
        kind: WorkspaceKind.PERSONAL,
        personalOwnerId: user.id,
        members: { create: { userId: user.id, role: WorkspaceRole.OWNER } },
      },
      select: { id: true },
    });
    await prisma.userSettings.create({
      data: {
        userId: user.id,
        timeZone: "Europe/Berlin",
        prefs: { keptPreference: "yes" },
      },
    });
    const workspace: WorkspaceAccess = {
      enabled: true,
      workspaceId,
      workspaceKind: WorkspaceKind.PERSONAL,
      role: WorkspaceRole.OWNER,
      dataScope: { mode: "workspace", workspaceId },
    };
    return { userId: user.id, workspace };
  }

  type Account = Awaited<ReturnType<typeof account>>;

  const commit = (a: Account, value: OnboardingAnswers) =>
    commitOnboarding({
      ...a,
      answers: value,
      timeZone: "Europe/Berlin",
      now,
    });

  const taskIds = async (userId: string) =>
    (
      await prisma.task.findMany({
        where: { userId, source: "onboarding", trashedAt: null },
        select: { id: true },
      })
    )
      .map((t) => t.id)
      .sort();

  const habitIds = async (userId: string) =>
    (await prisma.habit.findMany({ where: { userId }, select: { id: true } }))
      .map((h) => h.id)
      .sort();

  const prefsOf = async (userId: string) =>
    (
      await prisma.userSettings.findUnique({
        where: { userId },
        select: { prefs: true },
      })
    )?.prefs as Record<string, unknown>;

  afterAll(async () => {
    for (const userId of userIds) {
      await prisma.task.deleteMany({ where: { userId } });
      await prisma.habit.deleteMany({ where: { userId } });
      await prisma.project.deleteMany({ where: { userId } });
      await prisma.workspace.deleteMany({ where: { personalOwnerId: userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  it("the typed name becomes the account's, unless it has its own", async () => {
    const nameAfter = async (label: string, before: string | null) => {
      const a = await account(label);
      await prisma.user.update({
        where: { id: a.userId },
        data: { name: before },
      });
      await commit(a, answers);
      return (await prisma.user.findUnique({ where: { id: a.userId } }))?.name;
    };
    // Sign-up by email fills in the part before the "@".
    await expect(
      nameAfter("name-mail", `onboarding.${run}.name-mail`)
    ).resolves.toBe("Sam");
    await expect(nameAfter("name-none", null)).resolves.toBe("Sam");
    await expect(nameAfter("name-own", "Samuel Berg")).resolves.toBe(
      "Samuel Berg"
    );
  }, 120_000);

  it("writes once, keeps other preferences and replaces only its own rows", async () => {
    const a = await account("repeat");

    const first = await commit(a, answers);
    const written = await taskIds(a.userId);
    const habits = await habitIds(a.userId);
    expect(first.tasks).toBeGreaterThan(0);
    expect(written).toHaveLength(first.tasks);
    expect(habits.length).toBeGreaterThan(0);
    expect(habits).toHaveLength(first.habits);
    const prefs = await prefsOf(a.userId);
    expect(prefs).toMatchObject({ keptPreference: "yes" });
    expect(prefs.onboardingCommit).toBeDefined();
    expect((prefs.onboardingHabits as string[]).slice().sort()).toEqual(habits);

    /* The same answers again: nothing is written. */
    await expect(commit(a, answers)).resolves.toEqual(first);
    expect(await taskIds(a.userId)).toEqual(written);
    expect(await habitIds(a.userId)).toEqual(habits);

    /* Other answers: new tasks in place of the old, the same habits. */
    const changed = await commit(a, other);
    const replaced = await taskIds(a.userId);
    expect(replaced).toHaveLength(changed.tasks);
    expect(replaced.filter((id) => written.includes(id))).toEqual([]);
    expect(await habitIds(a.userId)).toEqual(habits);
    expect(await prefsOf(a.userId)).toMatchObject({ keptPreference: "yes" });

    /* Trashed tasks count as missing, so the same answers write them again. */
    await prisma.task.updateMany({
      where: { userId: a.userId, source: "onboarding" },
      data: { trashedAt: now },
    });
    const again = await commit(a, other);
    expect(again.tasks).toBeGreaterThan(0);
    expect(await taskIds(a.userId)).toHaveLength(again.tasks);
    expect(await habitIds(a.userId)).toEqual(habits);
  }, 120_000);

  it("writes one week for two commits at the same moment", async () => {
    const a = await account("together");

    const [one, two] = await Promise.all([
      commit(a, answers),
      commit(a, answers),
    ]);

    expect(two).toEqual(one);
    expect(await taskIds(a.userId)).toHaveLength(one.tasks);
    expect(await habitIds(a.userId)).toHaveLength(one.habits);
  }, 120_000);

  const TZ = "Europe/Berlin";
  const inTwoDays = formatInTimeZone(
    addCalendarDays(now, 2, TZ),
    TZ,
    "yyyy-MM-dd"
  );
  type Own = OnboardingAnswers["own"][number];
  const typed = (more: Partial<Own> = {}): OnboardingAnswers => ({
    ...openingAnswers(),
    reminders: "5",
    own: [
      {
        id: "own1",
        area: "home",
        title: "Call the landlord",
        minutes: 30,
        rep: 1,
        ...more,
      },
    ],
  });
  const rowsOf = (userId: string) =>
    prisma.task.findMany({
      where: { userId, source: "onboarding" },
      select: {
        title: true,
        isSample: true,
        isAutoScheduled: true,
        scheduleLocked: true,
        scheduledStart: true,
        dueDate: true,
        availableFrom: true,
      },
    });
  const remindersOf = (userId: string) =>
    prisma.taskReminder.count({ where: { userId } });

  it("shows a person with no calendar no meetings", async () => {
    const a = await account("no-calendar");
    const plan = await previewWeek({
      answers: typed(),
      userId: a.userId,
      timeZone: TZ,
      now,
    });
    expect(plan.events).toEqual([]);
    expect(plan.calendarName).toBeNull();
  }, 120_000);

  it("Just the day: a day, no hour, and the next tasks the same way", async () => {
    const a = await account("day");
    await commit(a, { ...typed(), timing: "day" });
    const [task, ...rest] = await rowsOf(a.userId);
    expect(rest).toEqual([]);
    expect(task).toMatchObject({
      isAutoScheduled: false,
      scheduledStart: null,
    });
    expect(task.dueDate).not.toBeNull();
    expect(task.dueDate).toEqual(task.availableFrom);
    expect(await remindersOf(a.userId)).toBe(0);
    expect(await prefsOf(a.userId)).toMatchObject({
      newTasks: "day",
      keptPreference: "yes",
    });
  }, 120_000);

  it("pins a time the person wrote", async () => {
    const a = await account("typed-time");
    await commit(a, typed({ day: inTwoDays, time: "17:00" }));
    const [task] = await rowsOf(a.userId);
    expect(task).toMatchObject({
      isAutoScheduled: false,
      scheduleLocked: true,
      scheduledStart: fromZonedTime(`${inTwoDays}T17:00:00`, TZ),
    });
    expect(await remindersOf(a.userId)).toBe(1);
    expect(await prefsOf(a.userId)).not.toHaveProperty("newTasks");
  }, 120_000);

  it("marks the examples nobody made theirs", async () => {
    const a = await account("examples");
    await commit(a, {
      ...openingAnswers(),
      areas: ["work", "home", "people"],
      picks: [...EXAMPLE_PICKS],
      examples: EXAMPLE_PICKS.slice(0, 2),
    });
    const rows = await rowsOf(a.userId);
    expect(rows).toHaveLength(3);
    expect(rows.filter((t) => t.isSample)).toHaveLength(2);
  }, 120_000);
});
