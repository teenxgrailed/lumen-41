import { NextRequest } from "next/server";

import { enqueueReschedule } from "@/lib/queue/enqueue";

import { POST } from "../route";

const create = jest.fn();
const createReminders = jest.fn();

jest.mock("@/lib/prisma", () => ({
  prisma: {
    task: { create: (args: unknown) => create(args) },
    taskReminder: { createMany: (args: unknown) => createReminders(args) },
  },
}));
jest.mock("@/lib/auth/api-auth", () => ({
  authenticateRequest: jest.fn(async () => ({
    userId: "u1",
    workspace: { workspaceId: "w1" },
  })),
}));
jest.mock("@/lib/entitlements", () => ({
  getPlan: jest.fn(async () => "PRO"),
}));
jest.mock("@/lib/flexible-hours-guard-server", () => ({
  isTaskPlacementBlocked: jest.fn(async () => false),
}));
jest.mock("@/lib/queue/enqueue", () => ({
  enqueueReschedule: jest.fn(async () => null),
}));
jest.mock("@/lib/task-block-push", () => ({
  schedulePushTaskBlock: jest.fn(),
}));

function post(body: Record<string, unknown>) {
  return POST(
    new NextRequest("http://localhost:3000/api/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

describe("POST /api/tasks status", () => {
  beforeEach(() => {
    create.mockReset();
    createReminders.mockReset();
    create.mockImplementation(async ({ data }) => ({
      id: "t1",
      deadline: null,
      dueDate: null,
      scheduledStart: null,
      scheduledEnd: null,
      ...data,
    }));
  });

  // Task.status has no database default and the v3 composer sends none, so
  // the create used to fail with a 500 ("Argument `status` is missing").
  it("opens the task as todo when the body names no status", async () => {
    const res = await post({ title: "Buy milk", estimatedMinutes: 30 });
    expect(res?.status).toBe(200);
    expect(create.mock.calls[0][0].data.status).toBe("todo");
  });

  it("keeps a status the caller names", async () => {
    const res = await post({ title: "Done already", status: "completed" });
    expect(res?.status).toBe(200);
    expect(create.mock.calls[0][0].data.status).toBe("completed");
  });

  it("gives a new task the plan's default reminders", async () => {
    const res = await post({ title: "Call Anna" });
    expect(res?.status).toBe(200);
    expect(createReminders).toHaveBeenCalledTimes(1);
  });

  it("adds no reminder when the app opts out with defaultReminders: false", async () => {
    const res = await post({
      title: "Call Anna",
      priority: "none",
      defaultReminders: false,
    });
    expect(res?.status).toBe(200);
    expect(createReminders).not.toHaveBeenCalled();
    // the opt-out is not a column: it never reaches the database
    expect(create.mock.calls[0][0].data).not.toHaveProperty("defaultReminders");
    expect(create.mock.calls[0][0].data.priority).toBe("none");
  });
});

describe("POST /api/tasks planning", () => {
  beforeEach(() => {
    jest.mocked(enqueueReschedule).mockReset().mockResolvedValue(null);
    create.mockReset();
    create.mockImplementation(async ({ data }) => ({
      id: "t1",
      scheduledStart: null,
      scheduledEnd: null,
      ...data,
    }));
  });

  it("starts planning at once for a task that is Needt's to place", async () => {
    await post({ title: "Call Anna", isAutoScheduled: true });
    expect(enqueueReschedule).toHaveBeenCalledWith("u1");
  });

  it("starts nothing for a task the person placed, or left alone", async () => {
    await post({ title: "Read" });
    await post({
      title: "Standup",
      isAutoScheduled: true,
      scheduledStart: "2027-01-04T14:00:00.000Z",
      scheduledEnd: "2027-01-04T14:30:00.000Z",
    });
    expect(enqueueReschedule).not.toHaveBeenCalled();
  });

  it("makes the task even when the queue is down", async () => {
    jest.mocked(enqueueReschedule).mockRejectedValue(new Error("no redis"));
    const res = await post({ title: "Call Anna", isAutoScheduled: true });
    expect(res?.status).toBe(200);
  });
});
