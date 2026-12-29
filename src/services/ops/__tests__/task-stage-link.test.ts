import { WorkspaceRole } from "@prisma/client";

import { runOp, undoAction } from "..";
import { createFakePrisma } from "./fake-prisma";
import {
  OWNER_ID,
  WORKSPACE_ID,
  access,
  opts,
  seedTask,
  taskRow,
} from "./harness";

const mockState = { db: createFakePrisma() };

jest.mock("@/lib/prisma", () => ({
  get prisma() {
    return mockState.db.client;
  },
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEvent: jest.fn(),
}));
jest.mock("@/lib/task-block-push", () => ({
  schedulePushTaskBlock: jest.fn(),
}));
jest.mock("@/services/connectors/webhooks", () => ({
  sendConnectorWebhook: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("@/services/time-tracking/timeEntries", () => ({
  recomputeTaskActuals: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("@/lib/mail-db", () => ({ getMailMessage: jest.fn() }));
jest.mock("@/lib/entitlements", () => ({
  getPlan: jest.fn().mockResolvedValue("FREE"),
}));
jest.mock("@/services/scheduling/TaskSchedulingService", () => ({
  scheduleAllTasksForUser: jest.fn(),
  scheduleAllTasksForUserDetailed: jest.fn(),
}));
jest.mock("@/lib/auth/workspace-auth", () => {
  const actual = jest.requireActual("@/lib/auth/workspace-auth");
  return { ...actual, resolveWorkspaceAccess: jest.fn() };
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
const workspaceAuth = require("@/lib/auth/workspace-auth");

let db = mockState.db;

beforeEach(() => {
  jest.clearAllMocks();
  mockState.db = createFakePrisma();
  db = mockState.db;
  workspaceAuth.resolveWorkspaceAccess.mockImplementation(
    async ({ requestedWorkspaceId }: { requestedWorkspaceId?: string }) =>
      access(WorkspaceRole.OWNER, requestedWorkspaceId)
  );
});

async function seedStage() {
  const p1 = await db.seed("project", {
    workspaceId: WORKSPACE_ID,
    name: "P1",
  });
  const p2 = await db.seed("project", {
    workspaceId: WORKSPACE_ID,
    name: "P2",
  });
  const stage = await seedTask(db, {
    title: "Stage",
    projectId: p1.id,
    isMilestone: true,
    roadmapOrder: 0,
  });
  const step = await seedTask(db, {
    title: "Step",
    projectId: p1.id,
    roadmapStageId: stage.id,
  });
  return { p1, p2, stage, step };
}

describe("task.update and the roadmap stage link", () => {
  it("a step that moves to another project leaves its stage, and undo puts the link back", async () => {
    const { p2, stage, step } = await seedStage();
    const moved = await runOp(
      "task.update",
      { taskId: step.id, projectId: p2.id },
      opts()
    );
    expect(taskRow(db, step.id)).toMatchObject({
      projectId: p2.id,
      roadmapStageId: null,
    });
    await undoAction(moved.actionId!, OWNER_ID);
    expect(taskRow(db, step.id).roadmapStageId).toBe(stage.id);
  });

  it("undo does not put the link back to a stage that was trashed or turned into a step since", async () => {
    const { p2, stage, step } = await seedStage();
    const moved = await runOp(
      "task.update",
      { taskId: step.id, projectId: p2.id },
      opts()
    );
    // Moved back by hand to the first project, then the stage is trashed.
    taskRow(db, stage.id).trashedAt = new Date();
    await undoAction(moved.actionId!, OWNER_ID);
    expect(taskRow(db, step.id)).toMatchObject({
      projectId: expect.any(String),
      roadmapStageId: null,
    });
  });

  it("undoing a project move leaves no link to a stage of the project it leaves", async () => {
    const { p1, p2, step } = await seedStage();
    // A task with no link moves from the first project to the second ...
    taskRow(db, step.id).roadmapStageId = null;
    const moved = await runOp(
      "task.update",
      { taskId: step.id, projectId: p2.id },
      opts()
    );
    // ... gets linked to a stage there ...
    const other = await seedTask(db, {
      title: "Other stage",
      projectId: p2.id,
      isMilestone: true,
      roadmapOrder: 0,
    });
    taskRow(db, step.id).roadmapStageId = other.id;
    // ... and the move is undone.
    await undoAction(moved.actionId!, OWNER_ID);
    expect(taskRow(db, step.id)).toMatchObject({
      projectId: p1.id,
      roadmapStageId: null,
    });
  });

  it("undo does not fail when the stage is gone for good", async () => {
    const { p2, stage, step } = await seedStage();
    const moved = await runOp(
      "task.update",
      { taskId: step.id, projectId: p2.id },
      opts()
    );
    db.tables.task.splice(
      db.tables.task.findIndex((r) => r.id === stage.id),
      1
    );
    const undone = await undoAction(moved.actionId!, OWNER_ID);
    expect(undone.status).toBe("undone");
    expect(taskRow(db, step.id).roadmapStageId).toBeNull();
  });

  it("a step that stays in its project keeps the link", async () => {
    const { p1, step, stage } = await seedStage();
    await runOp(
      "task.update",
      { taskId: step.id, projectId: p1.id, title: "Renamed" },
      opts()
    );
    expect(taskRow(db, step.id).roadmapStageId).toBe(stage.id);
  });

  it("a stage that moves to another project frees its steps", async () => {
    const { p2, stage, step } = await seedStage();
    await runOp("task.update", { taskId: stage.id, projectId: p2.id }, opts());
    expect(taskRow(db, step.id).roadmapStageId).toBeNull();
  });
});
