import { scheduleAllTasksForUser } from "@/services/scheduling/TaskSchedulingService";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { ensureNewAccountDefaults } from "@/lib/auth/new-account-defaults";
import { formatInTimeZone, fromZonedTime } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

import golden from "./rows-that-stay.golden.json";

/**
 * Rows that were in the database before a day typed in the app meant "on that
 * day": habits, repeats, dates from a connected AI, the setup's tasks, limits,
 * and older tasks of the app itself. They keep their hour and their warning to
 * the minute. The golden file is the answer of `main` before the change
 * (5084c780c), written by running this same file there with ROWS_GOLDEN=print.
 * Run with SCHEDULING_INTEGRATION=1 and a migrated database.
 */
const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;

const MONDAY = "2027-03-08";
const TUESDAY = "2027-03-09";
const WEDNESDAY = "2027-03-10";
const FRIDAY = "2027-03-12";
const ZONES = [
  "Europe/Zurich",
  "America/New_York",
  "Pacific/Auckland",
  "UTC",
] as const;
const MOMENTS = [
  [MONDAY, "10:00"],
  [MONDAY, "20:30"],
  [FRIDAY, "16:40"],
] as const;

describeIntegration.each(ZONES)("rows from before, %s", (tz) => {
  const here = (day: string) => fromZonedTime(`${day}T00:00:00`, tz);
  const utc = (day: string) => new Date(`${day}T00:00:00.000Z`);
  let userId: string;
  let habitId: string;

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: { email: `rows.${process.pid}.${Math.random()}@example.test` },
      select: { id: true },
    });
    userId = user.id;
    await ensureNewAccountDefaults(userId);
    await prisma.userSettings.update({
      where: { userId },
      data: { timeZone: tz },
    });
    await prisma.subscription.create({
      data: { userId, plan: "PRO", status: "ACTIVE" },
    });
    const workspace = await prisma.workspace.create({
      data: {
        name: "Personal",
        kind: WorkspaceKind.PERSONAL,
        personalOwnerId: userId,
        members: { create: { userId, role: WorkspaceRole.OWNER } },
      },
      select: { id: true },
    });
    const habit = await prisma.habit.create({
      data: {
        userId,
        workspaceId: workspace.id,
        title: "Stretch",
        targetOccurrencesPerWeek: 2,
        estimatedMinutes: 30,
      },
    });
    habitId = habit.id;
  });
  afterEach(() => jest.useRealTimers());
  afterAll(async () => {
    await prisma.task.deleteMany({ where: { userId } });
    await prisma.habit.deleteMany({ where: { userId } });
    await prisma.workspace.deleteMany({ where: { personalOwnerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  const rows = (): Record<string, object> => ({
    "habit, Monday": {
      habitId,
      habitOccurrenceAt: here(MONDAY),
      availableFrom: here(MONDAY),
      deadline: here(TUESDAY),
    },
    "habit, Tuesday": {
      habitId,
      habitOccurrenceAt: here(TUESDAY),
      availableFrom: here(TUESDAY),
      deadline: here(WEDNESDAY),
    },
    "habit, hard limit": {
      habitId,
      habitOccurrenceAt: here(WEDNESDAY),
      availableFrom: here(WEDNESDAY),
      deadline: here("2027-03-11"),
      hardDeadline: true,
    },
    "repeat, day set in the app": {
      isRecurring: true,
      recurrenceRule: "FREQ=WEEKLY;BYDAY=WE",
      dueDate: here(WEDNESDAY),
    },
    "repeat, day set by Claude": {
      isRecurring: true,
      recurrenceRule: "FREQ=WEEKLY;BYDAY=WE",
      dueDate: utc(WEDNESDAY),
    },
    "Claude, due today": { dueDate: utc(MONDAY) },
    "Claude, due Friday": { dueDate: utc(FRIDAY) },
    "Claude, due and deadline": {
      dueDate: utc(WEDNESDAY),
      deadline: utc(WEDNESDAY),
    },
    "Claude, due at an hour": {
      dueDate: fromZonedTime(`${TUESDAY}T15:00:00`, tz),
    },
    "setup, Monday": { source: "onboarding", availableFrom: here(MONDAY) },
    "setup, repeat as a task": {
      source: "onboarding",
      availableFrom: here(TUESDAY),
      deadline: here(WEDNESDAY),
    },
    "only a deadline, app": { deadline: here(WEDNESDAY) },
    "hard deadline, app": { deadline: here(FRIDAY), hardDeadline: true },
    "older app task, today": { dueDate: here(MONDAY) },
    "older app task, tomorrow": { dueDate: here(TUESDAY) },
    "older app task, Friday": { dueDate: here(FRIDAY) },
    "older app task, day and deadline": {
      dueDate: here(TUESDAY),
      deadline: here(FRIDAY),
    },
    "no date": {},
  });

  it.each(MOMENTS)(
    "%s %s",
    async (day, time) => {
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
      await prisma.task.deleteMany({ where: { userId } });
      const created = here(MONDAY).getTime() - 86_400_000;
      await prisma.task.createMany({
        data: Object.entries(rows()).map(([title, row], i) => ({
          title,
          status: "todo",
          userId,
          assigneeId: userId,
          estimatedMinutes: 45,
          isAutoScheduled: true,
          createdAt: new Date(created + i * 60_000),
          ...row,
        })),
      });

      // Twice: the second run reads what the first one wrote.
      await scheduleAllTasksForUser(userId, {});
      await scheduleAllTasksForUser(userId, {});

      const after = Object.fromEntries(
        (
          await prisma.task.findMany({
            where: { userId },
            orderBy: { createdAt: "asc" },
          })
        ).map((t) => [
          t.title,
          (t.scheduledStart
            ? formatInTimeZone(t.scheduledStart, tz, "EEE dd HH:mm")
            : "no time") + (t.scheduleAtRisk ? " late" : ""),
        ])
      );
      const key = `${tz} ${day} ${time}`;
      if (process.env.ROWS_GOLDEN === "print")
        process.stdout.write(`GOLDEN ${JSON.stringify([key, after])}\n`);
      else expect(after).toEqual((golden as Record<string, unknown>)[key]);
    },
    60_000
  );
});
