/**
 * A circle of waiting tasks on real Postgres: the app cannot make one, and one
 * already stored does not cost its tasks their time.
 * Runs with SCHEDULING_INTEGRATION=1.
 */
import { NextRequest } from "next/server";

import { PUT } from "@/app/api/tasks/[id]/route";
import { scheduleAllTasksForUser } from "@/services/scheduling/TaskSchedulingService";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { resolveWorkspaceAccess } from "@/lib/auth/workspace-auth";
import { newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/lib/queue/enqueue", () => ({
  isQueueConfigured: () => false,
  enqueueReschedule: jest.fn(async () => null),
}));
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEvent: jest.fn(async () => undefined),
  publishRealtimeEventSafe: jest.fn(async () => undefined),
}));

describeIntegration("tasks waiting on each other on Postgres", () => {
  const email = `circle-${process.pid}-${newDate().getTime()}@example.test`;
  let userId = "";
  const ids: Record<string, string> = {};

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
    for (const name of ["a", "b", "c"]) {
      ids[name] = (
        await prisma.task.create({
          data: {
            title: name,
            status: "todo",
            userId,
            assigneeId: userId,
            workspaceId,
            isAutoScheduled: true,
            duration: 30,
          },
        })
      ).id;
    }
    jest.mocked(authenticateRequest).mockResolvedValue({
      userId,
      workspace: await resolveWorkspaceAccess({ userId }),
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email } });
    await prisma.$disconnect();
  });

  const waitFor = async (task: string, on: string) => {
    const res = await PUT(
      new NextRequest(`http://localhost/api/tasks/${ids[task]}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dependsOnId: ids[on] }),
      }),
      { params: Promise.resolve({ id: ids[task] }) }
    );
    return { status: res!.status, text: await res!.text() };
  };

  it("refuses to close a circle of two or of three", async () => {
    expect((await waitFor("b", "a")).status).toBe(200);
    const pair = await waitFor("a", "b");
    expect(pair.status).toBe(400);
    expect(pair.text).toContain("wait on each other");

    expect((await waitFor("c", "b")).status).toBe(200);
    expect((await waitFor("a", "c")).status).toBe(400);
  });

  it("still gives a stored circle its times", async () => {
    await prisma.task.update({
      where: { id: ids.a },
      data: { dependsOnId: ids.c },
    });
    await scheduleAllTasksForUser(userId);
    const rows = await prisma.task.findMany({ where: { userId } });
    expect(rows.filter((row) => row.scheduledStart === null)).toEqual([]);
  });
});
