import { runOp, undoAction } from "@/services/ops";
import { scheduleAllTasksForUser } from "@/services/scheduling/TaskSchedulingService";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { ensureNewAccountDefaults } from "@/lib/auth/new-account-defaults";
import type { WorkspaceAccess } from "@/lib/auth/workspace-auth";
import { newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

import { planMyDay } from "../plan-day";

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
  /** A planned day, and an urgent task that makes the next run move it. */
  const planned = async () => {
    const task = await add("Old task", { dueDate: newDate() });
    const plan = await planMyDay({
      userId,
      workspace,
      actor: "user",
      takeDue: true,
    });
    const at = (await row(task.id)).scheduledStart;
    expect(at).not.toBeNull();
    await add("Urgent", { isAutoScheduled: true, priorityLevel: "URGENT" });
    await scheduleAllTasksForUser(userId, {});
    expect((await row(task.id)).scheduledStart).not.toEqual(at);
    return { task, actionId: plan.actionId! };
  };

  it("works after the program planned again", async () => {
    const { task, actionId } = await planned();
    expect((await undoAction(actionId, userId)).status).toBe("undone");
    expect(await row(task.id)).toEqual({
      scheduledStart: null,
      isAutoScheduled: false,
    });
  });

  it.each<[string, object]>([
    ["pinned it", { scheduleLocked: true }],
    ["finished it", { status: "completed" }],
    ["gave it another day", { dueDate: new Date("2030-01-01T00:00:00.000Z") }],
    ["threw it away", { trashedAt: new Date() }],
  ])("refuses when the person %s since", async (_, patch) => {
    const { task, actionId } = await planned();
    await prisma.task.update({ where: { id: task.id }, data: patch });
    expect((await undoAction(actionId, userId)).status).toBe("undo_conflict");
  });

  it("refuses when the person moved it through Ask Needt since", async () => {
    const { task, actionId } = await planned();
    const moved = await runOp(
      "task.move_to_day",
      { taskId: task.id, date: "2030-01-02" },
      { userId, workspace, actor: "agent" }
    );
    const at = (await row(task.id)).scheduledStart;
    expect((await undoAction(actionId, userId)).status).toBe("undo_conflict");
    expect((await row(task.id)).scheduledStart).toEqual(at);
    // Their own move taken back, the plan can be taken back too.
    expect((await undoAction(moved.actionId!, userId)).status).toBe("undone");
  });
});
