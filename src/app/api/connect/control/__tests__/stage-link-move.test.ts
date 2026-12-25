import { NextRequest } from "next/server";

import { POST } from "@/app/api/connect/control/route";
import { authenticateBearer } from "@/services/connectors/bearer";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { resolveWorkspaceAccess } from "@/lib/auth/workspace-auth";
import { prisma } from "@/lib/prisma";

jest.mock("@/services/connectors/bearer", () => ({
  ...jest.requireActual("@/services/connectors/bearer"),
  authenticateBearer: jest.fn(),
}));
jest.mock("@/lib/auth/workspace-auth", () => ({
  ...jest.requireActual("@/lib/auth/workspace-auth"),
  resolveWorkspaceAccess: jest.fn(),
}));
jest.mock("@/lib/auth/email-verification-access", () => ({
  getEmailVerificationStatus: jest
    .fn()
    .mockResolvedValue({ required: false, verified: true }),
}));
jest.mock("@/services/scheduling/TaskSchedulingService", () => ({
  scheduleAllTasksForUser: jest.fn(),
}));
jest.mock("@/lib/security/rate-limit", () => ({
  ...jest.requireActual("@/lib/security/rate-limit"),
  enforceRateLimits: jest.fn().mockResolvedValue(null),
  accountRule: jest.fn(),
}));
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEvent: jest.fn(),
  publishRealtimeEventSafe: jest.fn(),
}));
jest.mock("@/lib/task-block-push", () => ({
  schedulePushTaskBlock: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    connectorSettings: { findUnique: jest.fn() },
    task: {
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    project: { findFirst: jest.fn() },
  },
}));

const task = prisma.task as unknown as {
  findFirst: jest.Mock;
  updateMany: jest.Mock;
};

function control(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/connect/control", {
      method: "POST",
      headers: {
        authorization: "Bearer ndt_oat_token",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(authenticateBearer).mockResolvedValue({
    userId: "user-1",
    kind: "oauth",
    scopes: ["needt.read", "needt.write"],
    workspaceId: "workspace-1",
  });
  jest.mocked(resolveWorkspaceAccess).mockResolvedValue({
    enabled: true,
    workspaceId: "workspace-1",
    workspaceKind: WorkspaceKind.SHARED,
    role: WorkspaceRole.EDITOR,
    dataScope: { mode: "workspace", workspaceId: "workspace-1" },
  });
  (prisma.project.findFirst as jest.Mock).mockResolvedValue({ id: "p2" });
  task.updateMany.mockResolvedValue({ count: 1 });
});

describe("the connector's update_task, a move between projects", () => {
  it("clears the stage link of a task that leaves its project", async () => {
    task.findFirst.mockResolvedValue({ projectId: "p1", isMilestone: false });
    await control({ action: "update_task", id: "t1", projectId: "p2" });
    const update = task.updateMany.mock.calls[0][0];
    expect(update.data).toMatchObject({
      projectId: "p2",
      roadmapStageId: null,
    });
    // a step has no steps of its own to free
    expect(task.updateMany).toHaveBeenCalledTimes(1);
  });

  it("frees the steps of a stage that leaves its project", async () => {
    task.findFirst.mockResolvedValue({ projectId: "p1", isMilestone: true });
    await control({ action: "update_task", id: "stage", projectId: "p2" });
    expect(task.updateMany).toHaveBeenCalledWith({
      where: { roadmapStageId: "stage" },
      data: { roadmapStageId: null },
    });
  });

  it("leaves the link alone when the project does not change, or is not touched", async () => {
    task.findFirst.mockResolvedValue({ projectId: "p2", isMilestone: false });
    await control({ action: "update_task", id: "t1", projectId: "p2" });
    expect(task.updateMany.mock.calls[0][0].data).not.toHaveProperty(
      "roadmapStageId"
    );
    task.updateMany.mockClear();
    await control({ action: "update_task", id: "t1", title: "New" });
    expect(task.updateMany.mock.calls[0][0].data).not.toHaveProperty(
      "roadmapStageId"
    );
  });
});
