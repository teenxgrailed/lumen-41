import { runOp, undoAction } from "@/services/ops";
import { scheduleAllTasksForUser } from "@/services/scheduling/TaskSchedulingService";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { ensureNewAccountDefaults } from "@/lib/auth/new-account-defaults";
import type { WorkspaceAccess } from "@/lib/auth/workspace-auth";
import { addDays, formatInTimeZone, newDate } from "@/lib/date-utils";
import { HABIT_TASK_SOURCE } from "@/lib/plan-limits";
import { prisma } from "@/lib/prisma";
import { schedulePushTaskBlock } from "@/lib/task-block-push";

import { planMyDay } from "../plan-day";
import {
  applyReschedulePreview,
  createReschedulePreview,
  createTargetedReschedulePreview,
  undoReschedulePreview,
} from "../reschedule-preview";

process.env.ENCRYPTION_KEY ??= "0".repeat(64);

/**
 * Undo of Plan my day after the program has planned again by itself (a new
 * task, a calendar sync), and after the person has changed a task.
 * Run with SCHEDULING_INTEGRATION=1 and a migrated database.
 */
const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;

jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEvent: jest.fn(async () => undefined),
  publishRealtimeEventSafe: jest.fn(async () => undefined),
}));

jest.mock("@/lib/task-block-push", () => ({
  ...jest.requireActual("@/lib/task-block-push"),
  schedulePushTaskBlock: jest.fn(),
}));

// A planning run with Undo that started by itself: the operation is the same,
// the scheduler is told that nobody asked.
let startsByItself = false;
jest.mock("@/services/scheduling/TaskSchedulingService", () => {
  const actual = jest.requireActual(
    "@/services/scheduling/TaskSchedulingService"
  );
  return {
    ...actual,
    scheduleAllTasksForUser: (user: string, options: object) =>
      actual.scheduleAllTasksForUser(user, {
        ...options,
        ...(startsByItself && { keepPlaced: true }),
      }),
  };
});

describeIntegration("Undo of Plan my day on Postgres", () => {
  let userId: string;
  let workspace: WorkspaceAccess;

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: { email: `undo.${process.pid}.${Math.random()}@example.test` },
      select: { id: true },
    });
    userId = user.id;
    const { id: workspaceId } = await prisma.workspace.create({
      data: {
        name: "Personal",
        kind: WorkspaceKind.PERSONAL,
        personalOwnerId: userId,
        members: { create: { userId, role: WorkspaceRole.OWNER } },
      },
      select: { id: true },
    });
    await ensureNewAccountDefaults(userId);
    await prisma.subscription.create({
      data: { userId, plan: "PRO", status: "ACTIVE" },
    });
    workspace = {
      enabled: true,
      workspaceId,
      workspaceKind: WorkspaceKind.PERSONAL,
      role: WorkspaceRole.OWNER,
      dataScope: { mode: "workspace", workspaceId },
    };
  });
  beforeEach(() => prisma.task.deleteMany({ where: { userId } }));
  afterAll(async () => {
    await prisma.task.deleteMany({ where: { userId } });
    await prisma.workspace.deleteMany({ where: { personalOwnerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  const add = (title: string, more: object = {}) =>
    prisma.task.create({
      data: {
        title,
        status: "todo",
        userId,
        assigneeId: userId,
        workspaceId: workspace.workspaceId,
        estimatedMinutes: 30,
        ...more,
      },
      select: { id: true },
    });
  const row = (id: string) =>
    prisma.task.findUniqueOrThrow({
      where: { id },
      select: { scheduledStart: true, isAutoScheduled: true },
    });
  const press = () =>
    planMyDay({ userId, workspace, actor: "user", takeDue: true });
  const plansByItself = async () => {
    startsByItself = true;
    try {
      const { actionId } = await runOp(
        "schedule.auto",
        {},
        { userId, workspace, actor: "agent" }
      );
      return actionId!;
    } finally {
      startsByItself = false;
    }
  };
  /** Takes the task's time and lets a run nobody asked for move the task. */
  const replannedByItself = async <T>(
    taskId: string,
    run: () => Promise<T>
  ): Promise<T> => {
    const { scheduledStart, scheduledEnd } =
      await prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    await add("Pinned over it", {
      scheduleLocked: true,
      scheduledStart,
      scheduledEnd,
    });
    const result = await run();
    const now = (await row(taskId)).scheduledStart;
    expect(now).not.toBeNull();
    expect(now).not.toEqual(scheduledStart);
    return result;
  };
  const sync = () => scheduleAllTasksForUser(userId, { keepPlaced: true });
  /** A planned day, and a run nobody asked for that moved the task. */
  const planned = async () => {
    const task = await add("Old task", { dueDate: newDate() });
    const plan = await press();
    expect((await row(task.id)).scheduledStart).not.toBeNull();
    await replannedByItself(task.id, sync);
    return { task, actionId: plan.actionId! };
  };
  const inFiveDays = () => {
    const day = formatInTimeZone(addDays(newDate(), 5), "UTC", "yyyy-MM-dd");
    return newDate(`${day}T14:00:00.000Z`);
  };
  const undo = async (actionId: string) =>
    (await undoAction(actionId, userId)).status;

  it("works after the program planned again, more than once", async () => {
    const { task, actionId } = await planned();
    await replannedByItself(task.id, sync);
    expect(await undo(actionId)).toBe("undone");
    expect(await row(task.id)).toEqual({
      scheduledStart: null,
      isAutoScheduled: false,
    });
  });

  describe("of a run that started by itself", () => {
    const standing = async () => {
      const task = await add("Old task", { isAutoScheduled: true });
      await scheduleAllTasksForUser(userId, {});
      const at = async () => (await row(task.id)).scheduledStart;
      return { id: task.id, at, x: await at() };
    };

    it("works after the next one moved the task on", async () => {
      const { id, at, x } = await standing();
      const hourly = await replannedByItself(id, plansByItself);
      await replannedByItself(id, sync);
      expect(await undo(hourly)).toBe("undone");
      expect(await at()).toEqual(x);
    });

    it("works for one after another, newest first", async () => {
      const { id, at, x } = await standing();
      const first = await replannedByItself(id, plansByItself);
      await replannedByItself(id, sync);
      const b = await at();
      const second = await replannedByItself(id, plansByItself);
      await replannedByItself(id, sync);
      expect(await undo(second)).toBe("undone");
      expect(await at()).toEqual(b);
      expect(await undo(first)).toBe("undone");
      expect(await at()).toEqual(x);
    });

    it("refuses when the person chose a time in between", async () => {
      const { id } = await standing();
      const hourly = await replannedByItself(id, plansByItself);
      const scheduledStart = inFiveDays();
      const scheduledEnd = newDate(scheduledStart.getTime() + 1_800_000);
      await prisma.task.update({
        where: { id },
        data: { scheduledStart, scheduledEnd },
      });
      await replannedByItself(id, sync);
      expect(await undo(hourly)).toBe("undo_conflict");
    });
  });

  it("works when the program found no place for the task", async () => {
    const { task, actionId } = await planned();
    const start = newDate(newDate().getTime() - 3_600_000);
    await add("Everything", {
      scheduleLocked: true,
      scheduledStart: start,
      scheduledEnd: addDays(start, 60),
    });
    await scheduleAllTasksForUser(userId, { keepPlaced: true });
    expect((await row(task.id)).scheduledStart).toBeNull();
    expect(await undo(actionId)).toBe("undone");
  });

  it("works after a new title through Ask Needt", async () => {
    const { task, actionId } = await planned();
    await runOp(
      "task.update",
      { taskId: task.id, title: "Renamed" },
      { userId, workspace, actor: "agent" }
    );
    expect(await undo(actionId)).toBe("undone");
  });

  it.each<[string, object]>([
    ["pinned it", { scheduleLocked: true }],
    ["finished it", { status: "completed" }],
    ["gave it another day", { dueDate: new Date("2030-01-01T00:00:00.000Z") }],
    ["threw it away", { trashedAt: new Date() }],
    ["gave it a first day", { startDate: new Date("2030-01-01T00:00:00Z") }],
    ["made the deadline hard", { hardDeadline: true }],
    ["changed the estimate", { estLikely: 120 }],
    ["changed the priority", { priorityLevel: "URGENT" }],
    ["took it off the calendar", { noSlot: true }],
    [
      "gave it a time without a pin",
      {
        scheduledStart: new Date("2030-01-01T10:00:00.000Z"),
        scheduledEnd: new Date("2030-01-01T10:30:00.000Z"),
      },
    ],
  ])("refuses when the person %s since", async (_, patch) => {
    const { task, actionId } = await planned();
    await prisma.task.update({ where: { id: task.id }, data: patch });
    expect(await undo(actionId)).toBe("undo_conflict");
  });

  it("refuses when the person gave it other hours since", async () => {
    const { task, actionId } = await planned();
    const { id: scheduleId } = await prisma.workSchedule.create({
      data: { userId, name: `Evenings ${task.id}`, timeZone: "UTC" },
      select: { id: true },
    });
    await prisma.task.update({ where: { id: task.id }, data: { scheduleId } });
    expect(await undo(actionId)).toBe("undo_conflict");
    // No hours in it: left behind, it would leave the next tests no room.
    await prisma.workSchedule.delete({ where: { id: scheduleId } });
  });

  it("refuses when the person made it wait for another task", async () => {
    const { task, actionId } = await planned();
    const { id: blockerTaskId } = await add("First this");
    await prisma.taskDependency.create({
      data: {
        workspaceId: workspace.workspaceId,
        userId,
        blockerTaskId,
        blockedTaskId: task.id,
      },
    });
    expect(await undo(actionId)).toBe("undo_conflict");
  });

  it("refuses when the person moved it through Ask Needt since", async () => {
    const { task, actionId } = await planned();
    const moved = await runOp(
      "task.move_to_day",
      { taskId: task.id, date: "2030-01-02" },
      { userId, workspace, actor: "agent" }
    );
    const at = (await row(task.id)).scheduledStart;
    expect(await undo(actionId)).toBe("undo_conflict");
    expect((await row(task.id)).scheduledStart).toEqual(at);
    // Their own move taken back, the plan can be taken back too.
    expect(await undo(moved.actionId!)).toBe("undone");
    expect(await undo(actionId)).toBe("undone");
  });

  it("refuses when the person chose a time through a preview", async () => {
    const { task, actionId } = await planned();
    const start = inFiveDays();
    const preview = await createTargetedReschedulePreview(userId, workspace, {
      taskId: task.id,
      start,
      end: newDate(start.getTime() + 1_800_000),
    });
    const { undoToken } = await applyReschedulePreview(
      userId,
      workspace,
      preview.previewToken
    );
    expect(await undo(actionId)).toBe("undo_conflict");
    expect((await row(task.id)).scheduledStart).toEqual(start);
    // The chosen time taken back, the plan can be taken back too.
    await undoReschedulePreview(userId, workspace, undoToken);
    expect(await undo(actionId)).toBe("undone");
  });

  it("refuses when a run moved it on from a time the person chose", async () => {
    const { task, actionId } = await planned();
    const start = inFiveDays();
    const preview = await createTargetedReschedulePreview(userId, workspace, {
      taskId: task.id,
      start,
      end: newDate(start.getTime() + 1_800_000),
    });
    await applyReschedulePreview(userId, workspace, preview.previewToken);
    await replannedByItself(task.id, sync);
    expect(await undo(actionId)).toBe("undo_conflict");
  });

  it("refuses after Keep on a whole new plan", async () => {
    const { task, actionId } = await planned();
    await add("Urgent", { isAutoScheduled: true, priorityLevel: "URGENT" });
    const preview = await createReschedulePreview(userId, workspace);
    await applyReschedulePreview(userId, workspace, preview.previewToken);
    const kept = (await row(task.id)).scheduledStart;
    expect(await undo(actionId)).toBe("undo_conflict");
    expect((await row(task.id)).scheduledStart).toEqual(kept);
  });

  it("takes two presses back only from the last one", async () => {
    const task = await add("One", { dueDate: newDate() });
    const first = await press();
    const at = (await row(task.id)).scheduledStart;
    await add("Urgent", { isAutoScheduled: true, priorityLevel: "URGENT" });
    const second = await press();
    const now = (await row(task.id)).scheduledStart;
    expect(await undo(first.actionId!)).toBe("undo_conflict");
    expect((await row(task.id)).scheduledStart).toEqual(now);
    expect(await undo(second.actionId!)).toBe("undone");
    expect((await row(task.id)).scheduledStart).toEqual(at);
    expect(await undo(first.actionId!)).toBe("undone");
    expect((await row(task.id)).scheduledStart).toBeNull();
  });

  it("hides a habit's day again when it takes its hour back", async () => {
    const day = formatInTimeZone(addDays(newDate(), 3), "UTC", "yyyy-MM-dd");
    const habit = await add("Stretch", {
      source: HABIT_TASK_SOURCE,
      noSlot: true,
      isAutoScheduled: true,
      availableFrom: newDate(`${day}T00:00:00.000Z`),
      deadline: newDate(`${day}T23:59:00.000Z`),
      hardDeadline: true,
    });
    const shown = { where: { id: habit.id }, select: { noSlot: true } };
    const plan = await press();
    expect(await prisma.task.findUnique(shown)).toEqual({ noSlot: false });
    expect(await undo(plan.actionId!)).toBe("undone");
    expect(await prisma.task.findUnique(shown)).toEqual({ noSlot: true });
  });

  it("sends the calendar event back with the task", async () => {
    const task = await add("With an event", { dueDate: newDate() });
    const plan = await press();
    await prisma.task.update({
      where: { id: task.id },
      data: { blockEventId: "event-1", blockFeedId: "feed-1" },
    });
    expect(await undo(plan.actionId!)).toBe("undone");
    expect(
      await prisma.task.findUnique({
        where: { id: task.id },
        select: { blockDirty: true },
      })
    ).toEqual({ blockDirty: true });
    expect(schedulePushTaskBlock).toHaveBeenCalledWith(userId, task.id);
  });
});
