/**
 * The hourly replan on real Postgres: it plans, it can be undone, an Undo is
 * respected, and it writes nothing when nothing would move.
 * Runs with SCHEDULING_INTEGRATION=1.
 */
import { NextRequest } from "next/server";

import { GET } from "@/app/api/schedule/auto-plan/route";
import { undoAction } from "@/services/ops";
import { runAutoPlan } from "@/services/scheduling/auto-plan";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";
import { publishRealtimeEvent } from "@/lib/realtime/publish";

const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/lib/task-block-push", () => ({
  ...jest.requireActual("@/lib/task-block-push"),
  repushDirtyBlocks: jest.fn(),
}));
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEvent: jest.fn(async () => undefined),
  publishRealtimeEventSafe: jest.fn(async () => undefined),
}));

describeIntegration("the hourly replan on Postgres", () => {
  const email = `auto-plan-${process.pid}-${newDate().getTime()}@example.test`;
  let userId = "";
  let taskId = "";

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: {
        email,
        autoScheduleSettings: {
          create: {
            workDays: "[0,1,2,3,4,5,6]",
            workHourStart: 9,
            workHourEnd: 17,
          },
        },
      },
    });
    userId = user.id;
    const { id: workspaceId } = await prisma.workspace.create({
      data: {
        name: "Personal",
        kind: WorkspaceKind.PERSONAL,
        personalOwnerId: userId,
        members: { create: { userId, role: WorkspaceRole.OWNER } },
      },
    });
    taskId = (
      await prisma.task.create({
        data: {
          title: "One hour",
          status: "todo",
          userId,
          assigneeId: userId,
          workspaceId,
          isAutoScheduled: true,
          duration: 60,
        },
      })
    ).id;
    jest.mocked(authenticateRequest).mockResolvedValue({ userId });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email } });
    await prisma.$disconnect();
  });

  const start = async () =>
    (await prisma.task.findUniqueOrThrow({ where: { id: taskId } }))
      .scheduledStart;
  const actions = () => prisma.agentAction.count({ where: { userId } });
  const latest = async () => {
    const res = await GET(new NextRequest("http://localhost/x"));
    return (await res!.json()) as {
      actionId: string | null;
      message: string | null;
    };
  };

  /** As if the last change to the person's tasks were a while ago. */
  const leftAlone = () =>
    prisma.$executeRaw`UPDATE "Task" SET "updatedAt" = now() at time zone 'utc' - interval '10 minutes' WHERE "userId" = ${userId}`;

  it("waits while a task is being edited", async () => {
    // Just made: that is an edit.
    await expect(runAutoPlan(userId)).resolves.toEqual({
      ran: false,
      reason: "editing",
    });
    expect(await start()).toBeNull();
    expect(await actions()).toBe(0);
    await leftAlone();
  });

  it("says nothing when only the edited task moved", async () => {
    await expect(runAutoPlan(userId, [taskId])).resolves.toMatchObject({
      ran: true,
      moved: 0,
    });
    expect(await start()).not.toBeNull();
    expect((await latest()).message).toBeNull();
    expect(publishRealtimeEvent).not.toHaveBeenCalledWith(
      userId,
      "auto-planned",
      expect.anything()
    );
    // Back to a task without a time, and no run behind it.
    await prisma.agentAction.deleteMany({ where: { userId } });
    await prisma.scheduledBlock.deleteMany({ where: { userId } });
    await prisma.task.update({
      where: { id: taskId },
      data: { scheduledStart: null, scheduledEnd: null, lastScheduled: null },
    });
    await leftAlone();
  });

  it("plans, says so, is undone, and stays undone", async () => {
    const first = await runAutoPlan(userId);
    expect(first).toMatchObject({ ran: true, moved: 1 });
    expect(await start()).not.toBeNull();
    const shown = await latest();
    expect(shown.message).toBe("Needt moved 1 task");
    expect(publishRealtimeEvent).toHaveBeenCalledWith(userId, "auto-planned", {
      actionId: shown.actionId,
      message: shown.message,
    });

    // Later, with nothing edited since: nothing would move, nothing is
    // written. The rows' times are put back, so Undo sees what the run left.
    const count = await actions();
    const left = await prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    await leftAlone();
    await expect(runAutoPlan(userId)).resolves.toEqual({
      ran: false,
      reason: "nothing-to-move",
    });
    expect(await actions()).toBe(count);
    // The second run in a row says nothing: "Needt moved…" was sent once.
    expect(
      jest
        .mocked(publishRealtimeEvent)
        .mock.calls.filter((call) => call[1] === "auto-planned")
    ).toHaveLength(1);
    await prisma.$executeRaw`UPDATE "Task" SET "updatedAt" = ${left.updatedAt} WHERE id = ${taskId}`;

    await expect(undoAction(shown.actionId!, userId)).resolves.toMatchObject({
      status: "undone",
    });
    expect(await start()).toBeNull();
    expect((await latest()).actionId).toBeNull();
    await leftAlone();

    await expect(runAutoPlan(userId)).resolves.toEqual({
      ran: false,
      reason: "undone",
    });
    expect(await start()).toBeNull();
  });
});
