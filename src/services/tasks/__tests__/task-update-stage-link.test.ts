/**
 * The shared update service (MCP needt_update_task): a task is a step of a
 * stage through `roadmapStageId`. The stage is checked, a project move clears
 * the link, and a stage that is un-marked or moved frees its steps.
 */
import type { WorkspaceAccess } from "@/lib/auth/workspace-auth";

import { updateTaskFields } from "../task-update";

const taskFindFirst = jest.fn();
const taskUpdate = jest.fn();
const taskUpdateMany = jest.fn();
const taskCount = jest.fn();
const endFocus = jest.fn();
const schedule = jest.fn();

jest.mock("@/lib/prisma", () => ({
  prisma: {
    task: {
      findFirst: (...a: unknown[]) => taskFindFirst(...a),
      update: (...a: unknown[]) => taskUpdate(...a),
      updateMany: (...a: unknown[]) => taskUpdateMany(...a),
      count: (...a: unknown[]) => taskCount(...a),
    },
    project: { findFirst: jest.fn().mockResolvedValue({ id: "p2" }) },
    taskListMapping: { findFirst: jest.fn().mockResolvedValue(null) },
  },
}));
jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));
jest.mock("@/lib/auth/workspace-auth", () => ({
  workspaceDataScopeWhere: () => ({ userId: "u1" }),
}));
jest.mock("@/lib/task-block-push", () => ({
  schedulePushTaskBlock: jest.fn(),
}));
jest.mock("@/lib/task-sync/task-change-tracker", () => ({
  ChangeType: {},
  TaskChangeTracker: jest.fn(),
}));
jest.mock("@/services/connectors/webhooks", () => ({
  sendConnectorWebhook: jest.fn(),
}));
jest.mock("@/services/pages/page-service", () => ({ getPage: jest.fn() }));
jest.mock("@/services/scheduling/TaskSchedulingService", () => ({
  scheduleAllTasksForUser: (...a: unknown[]) => schedule(...a),
}));
jest.mock("@/services/tasks/dependencies", () => ({
  findTaskProjectMoveConflict: jest.fn(),
}));
jest.mock("@/services/tasks/subtasks", () => ({ checkBlocker: jest.fn() }));
jest.mock("@/services/tasks/task-fields", () => ({
  checkLabelsAndHours: jest.fn().mockResolvedValue({ ok: true }),
  parseRepeatRule: jest.fn(),
}));
jest.mock("@/services/time-tracking/timeEntries", () => ({
  recomputeTaskActuals: jest.fn(),
}));
jest.mock("@/services/focus/completion-ends-focus", () => ({
  endFocusForCompletedTask: (...a: unknown[]) => endFocus(...a),
}));

const workspace = {
  workspaceId: "w1",
  dataScope: { mode: "personal" },
} as unknown as WorkspaceAccess;

const base = {
  id: "t1",
  title: "Hang the rails",
  status: "todo",
  isArchived: false,
  isRecurring: false,
  recurrenceRule: null,
  workspaceId: "w1",
  assigneeId: null,
  project: null,
  tags: [],
  projectId: "p1",
  isMilestone: false,
  roadmapStageId: null as string | null,
};
const stageRow = { isMilestone: true, projectId: "p1", roadmapStageId: null };

const update = (patch: Record<string, unknown>) =>
  updateTaskFields({
    userId: "u1",
    workspace,
    taskId: "t1",
    patch: patch as never,
  });

/** findFirst answers the task first, then (a link check) the stage. */
const answers = (task: Record<string, unknown>, stage: unknown = stageRow) => {
  taskFindFirst.mockReset();
  taskFindFirst.mockResolvedValueOnce({ ...base, ...task });
  taskFindFirst.mockResolvedValueOnce(stage);
  taskFindFirst.mockResolvedValue({ ...base, ...task });
};

beforeEach(() => {
  jest.clearAllMocks();
  taskCount.mockResolvedValue(0);
  taskUpdate.mockImplementation(async ({ data }) => ({ ...base, ...data }));
});

describe("roadmapStageId through the shared update service", () => {
  it("links the task to a stage of its project", async () => {
    answers({});
    const out = await update({ roadmapStageId: "s1" });
    expect(out.ok).toBe(true);
    expect(taskUpdate.mock.calls[0][0].data).toMatchObject({
      roadmapStageId: "s1",
    });
  });

  it("takes the task out of its stage on null", async () => {
    answers({ roadmapStageId: "s1" });
    await update({ roadmapStageId: null });
    expect(taskUpdate.mock.calls[0][0].data).toMatchObject({
      roadmapStageId: null,
    });
  });

  it.each([
    ["a stage of another project", { projectId: "p9" }],
    ["a task that is not a stage", { isMilestone: false }],
    ["a stage that is itself a step", { roadmapStageId: "s0" }],
  ])("refuses %s", async (_name, stage) => {
    answers({}, { ...stageRow, ...stage });
    const out = await update({ roadmapStageId: "s1" });
    expect(out).toMatchObject({ ok: false, status: 400 });
    expect(taskUpdate).not.toHaveBeenCalled();
  });

  it("refuses a missing stage, a stage task and a task that already has steps", async () => {
    answers({}, null);
    expect(await update({ roadmapStageId: "ghost" })).toMatchObject({
      ok: false,
      status: 400,
    });
    answers({ isMilestone: true });
    expect(await update({ roadmapStageId: "s1" })).toMatchObject({
      ok: false,
      status: 400,
    });
    answers({});
    taskCount.mockResolvedValue(2);
    expect(await update({ roadmapStageId: "s1" })).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(taskUpdate).not.toHaveBeenCalled();
  });

  it("moving the task to another project clears the link", async () => {
    answers({ roadmapStageId: "s1" });
    await update({ projectId: "p2" });
    expect(taskUpdate.mock.calls[0][0].data).toMatchObject({
      projectId: "p2",
      roadmapStageId: null,
    });
  });

  it("leaves the link alone when the write does not touch the project", async () => {
    answers({ roadmapStageId: "s1" });
    await update({ title: "Hang the rails (all)" });
    expect(taskUpdate.mock.calls[0][0].data).not.toHaveProperty(
      "roadmapStageId"
    );
  });

  it("making the task a stage clears its own link", async () => {
    answers({ roadmapStageId: "s1" });
    await update({ isMilestone: true });
    expect(taskUpdate.mock.calls[0][0].data).toMatchObject({
      isMilestone: true,
      roadmapStageId: null,
    });
    expect(taskUpdateMany).not.toHaveBeenCalled();
  });

  it("un-marking a stage, or moving it, frees the steps under it", async () => {
    answers({ isMilestone: true });
    await update({ isMilestone: false });
    expect(taskUpdateMany).toHaveBeenLastCalledWith({
      where: { roadmapStageId: "t1" },
      data: { roadmapStageId: null },
    });
    taskUpdateMany.mockClear();
    answers({ isMilestone: true });
    await update({ projectId: "p2" });
    expect(taskUpdateMany).toHaveBeenCalledTimes(1);
  });
});
