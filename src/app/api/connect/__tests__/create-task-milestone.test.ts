import { NextRequest } from "next/server";

import { POST } from "@/app/api/connect/tasks/route";
import { authenticateConnectorRequest } from "@/services/connectors/auth";
import { scheduleAllTasksForUser } from "@/services/scheduling/TaskSchedulingService";

import { prisma } from "@/lib/prisma";

jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEventSafe: jest.fn(),
}));
jest.mock("@/services/connectors/auth", () => ({
  authenticateConnectorRequest: jest.fn(),
}));
jest.mock("@/services/easy-start/queue", () => ({
  queueEasyStart: jest.fn(),
}));
jest.mock("@/services/pages/page-service", () => ({ getPage: jest.fn() }));
jest.mock("@/services/scheduling/TaskSchedulingService", () => ({
  scheduleAllTasksForUser: jest.fn(),
}));
jest.mock("@/services/tasks/task-fields", () => ({
  checkLabelsAndHours: jest.fn().mockResolvedValue({ ok: true }),
  parseRepeatRule: jest.fn(),
}));
jest.mock("@/services/tasks/task-placement", () => ({
  planPlacement: jest.fn().mockResolvedValue(null),
  writeFrozenPlacement: jest.fn(),
}));
jest.mock("@/lib/activation-events", () => ({ recordActivation: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    userSettings: {
      findUnique: jest.fn().mockResolvedValue({ timeZone: "Europe/Zurich" }),
    },
    project: { findFirst: jest.fn() },
    task: { create: jest.fn(), findFirst: jest.fn() },
  },
}));

const db = prisma as unknown as {
  project: { findFirst: jest.Mock };
  task: { create: jest.Mock; findFirst: jest.Mock };
};

const workspace = {
  enabled: true,
  workspaceId: "w1",
  workspaceKind: "PERSONAL",
  role: "OWNER",
  dataScope: { mode: "personal" },
};

const post = async (body: unknown): Promise<Response> =>
  (await POST(
    new NextRequest("http://localhost/api/connect/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  ))!;

beforeEach(() => {
  jest.clearAllMocks();
  (authenticateConnectorRequest as jest.Mock).mockResolvedValue({
    userId: "u1",
    workspace,
  });
  db.project.findFirst.mockResolvedValue({ id: "p1" });
  db.task.create.mockResolvedValue({ id: "t1" });
  db.task.findFirst.mockResolvedValue(null);
});

describe("POST /api/connect/tasks: milestone and roadmapOrder", () => {
  it("creates a stage of its project with its place", async () => {
    const res = await post({
      title: "Auth flow",
      projectId: "p1",
      milestone: true,
      roadmapOrder: 2,
    });
    expect(res.status).toBe(201);
    expect(db.task.create.mock.calls[0][0].data).toMatchObject({
      isMilestone: true,
      roadmapOrder: 2,
      projectId: "p1",
    });
  });

  it("a plain task is not a stage", async () => {
    await post({ title: "Plain", projectId: "p1" });
    const data = db.task.create.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("isMilestone");
    expect(data).not.toHaveProperty("roadmapOrder");
  });

  it.each([
    [{ milestone: "yes", projectId: "p1" }],
    [{ roadmapOrder: -1, projectId: "p1" }],
    [{ roadmapOrder: 1.5, projectId: "p1" }],
    [{ milestone: true }],
  ])("refuses %j and creates nothing", async (extra) => {
    const res = await post({ title: "T", ...extra });
    expect(res.status).toBe(400);
    expect(db.task.create).not.toHaveBeenCalled();
  });
});

describe("POST /api/connect/tasks: roadmapStageId", () => {
  const stage = (over: Record<string, unknown> = {}) =>
    db.task.findFirst.mockResolvedValue({
      isMilestone: true,
      projectId: "p1",
      roadmapStageId: null,
      ...over,
    });

  it("makes the task a step of a stage of its project", async () => {
    stage();
    const res = await post({
      title: "Hang the rails",
      projectId: "p1",
      roadmapStageId: "s1",
    });
    expect(res.status).toBe(201);
    expect(db.task.create.mock.calls[0][0].data).toMatchObject({
      projectId: "p1",
      roadmapStageId: "s1",
    });
  });

  it.each([
    ["a stage of another project", { projectId: "p2" }, {}],
    ["a task that is not a stage", { isMilestone: false }, {}],
    ["a stage that is itself a step", { roadmapStageId: "s0" }, {}],
    ["a missing stage", null, {}],
    ["a new stage (a stage cannot sit under a stage)", {}, { milestone: true }],
    ["a task with no project", {}, { projectId: undefined }],
  ])("refuses %s and creates nothing", async (_name, stageRow, extra) => {
    if (stageRow === null) db.task.findFirst.mockResolvedValue(null);
    else stage(stageRow);
    const res = await post({
      title: "T",
      projectId: "p1",
      roadmapStageId: "s1",
      ...extra,
    });
    expect(res.status).toBe(400);
    expect(db.task.create).not.toHaveBeenCalled();
  });

  it("refuses an id that is not a string", async () => {
    const res = await post({
      title: "T",
      projectId: "p1",
      roadmapStageId: 5,
    });
    expect(res.status).toBe(400);
    expect(db.task.create).not.toHaveBeenCalled();
  });
});

describe("POST /api/connect/tasks: the scheduler fails after the save", () => {
  it("answers with the task and says not to create it again", async () => {
    (scheduleAllTasksForUser as jest.Mock).mockRejectedValueOnce(
      new Error("no settings")
    );
    const res = await post({ title: "Call the bank" });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      id: "t1",
      note: expect.stringContaining("Do not create it again"),
    });
    expect(db.task.create).toHaveBeenCalledTimes(1);
  });

  it("carries no note when the scheduler worked", async () => {
    const res = await post({ title: "Call the bank" });
    expect(await res.json()).not.toHaveProperty("note");
  });
});

describe("POST /api/connect/tasks: where the person finds it", () => {
  it("says so in the answer", async () => {
    const res = await post({ title: "Call the bank" });
    expect((await res.json()).where).toBe("Tasks → Inbox: it has no day yet.");
  });

  it("still answers created when that cannot be worked out", async () => {
    db.task.create.mockResolvedValue({ id: "t1", dueDate: "not a date" });
    const res = await post({ title: "Call the bank" });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ id: "t1" });
  });
});
