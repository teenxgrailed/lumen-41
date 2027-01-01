import { NextRequest } from "next/server";

import { PUT } from "@/app/api/tasks/[id]/route";
import { sendConnectorWebhook } from "@/services/connectors/webhooks";
import { scheduleAllTasksForUser } from "@/services/scheduling/TaskSchedulingService";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { ensureNewAccountDefaults } from "@/lib/auth/new-account-defaults";
import { newDate } from "@/lib/date-utils";
import { type ApiTask, taskFromApi } from "@/lib/needt3/map";
import { seenBefore } from "@/lib/needt3/seen-before";
import { prisma } from "@/lib/prisma";

/**
 * A tick made without a network, sent after the planner has moved the task.
 * Run with SCHEDULING_INTEGRATION=1 and a migrated database.
 */
const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/services/connectors/webhooks", () => ({
  sendConnectorWebhook: jest.fn(async () => undefined),
}));
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEvent: jest.fn(async () => undefined),
  publishRealtimeEventSafe: jest.fn(async () => undefined),
}));

describeIntegration("An offline tick on Postgres", () => {
  let userId: string;
  let workspaceId: string;

  beforeAll(async () => {
    ({ id: userId } = await prisma.user.create({
      data: { email: `off.${process.pid}.${Math.random()}@example.test` },
      select: { id: true },
    }));
    ({ id: workspaceId } = await prisma.workspace.create({
      data: {
        name: "Personal",
        kind: WorkspaceKind.PERSONAL,
        personalOwnerId: userId,
        members: { create: { userId, role: WorkspaceRole.OWNER } },
      },
      select: { id: true },
    }));
    await ensureNewAccountDefaults(userId);
    jest.mocked(authenticateRequest).mockResolvedValue({
      userId,
      workspace: {
        enabled: true,
        workspaceId,
        workspaceKind: WorkspaceKind.PERSONAL,
        role: WorkspaceRole.OWNER,
        dataScope: { mode: "workspace", workspaceId },
      },
    } as never);
  });
  afterAll(async () => {
    await prisma.task.deleteMany({ where: { userId } });
    await prisma.workspace.deleteMany({ where: { personalOwnerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  /** A task whose time has passed, and the tick of it kept on the device. */
  const ticked = async () => {
    const past = newDate(newDate().getTime() - 2 * 3_600_000);
    const task = await prisma.task.create({
      data: {
        title: "Call Anna",
        status: "todo",
        userId,
        assigneeId: userId,
        workspaceId,
        isAutoScheduled: true,
        estimatedMinutes: 30,
        scheduledStart: past,
        scheduledEnd: newDate(past.getTime() + 1_800_000),
      },
    });
    const shown = taskFromApi(
      JSON.parse(JSON.stringify(task)) as ApiTask,
      "UTC"
    );
    const body = JSON.stringify({
      status: "completed",
      seen: seenBefore(shown, { done: true }, "UTC"),
    });
    const send = async () =>
      (await PUT(
        new NextRequest(`http://localhost/api/tasks/${task.id}`, {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            "if-match": task.updatedAt.toISOString(),
            "x-needt-offline-scope": `2:${userId}:${workspaceId}`,
            "x-idempotency-key": `tick-${task.id}`,
          },
          body,
        }),
        { params: Promise.resolve({ id: task.id }) }
      ))!;
    const row = () => prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    return { task, send, row };
  };

  it("is saved though the planner has moved the task", async () => {
    const { task, send, row } = await ticked();
    await scheduleAllTasksForUser(userId, { keepPlaced: true });
    expect((await row()).scheduledStart).not.toEqual(task.scheduledStart);
    expect((await send()).status).toBe(200);
    expect((await row()).status).toBe("completed");
  });

  it("is known as saved when something after the write failed", async () => {
    const { send, row } = await ticked();
    jest
      .mocked(sendConnectorWebhook)
      .mockRejectedValueOnce(new Error("webhook down"));
    expect((await send()).status).toBe(500);
    expect((await row()).status).toBe("completed");
    const again = await send();
    expect(again.status).toBe(202);
    expect(await again.json()).toMatchObject({ replayed: true });
  });
});
