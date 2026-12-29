import { prisma } from "@/lib/prisma";

import { createPrismaImportStore } from "../prisma-store";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    project: { findFirst: jest.fn() },
    task: { findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
  },
}));
jest.mock("@/lib/activation-events", () => ({ recordActivation: jest.fn() }));

const db = prisma as unknown as {
  project: { findFirst: jest.Mock };
  task: { findFirst: jest.Mock; update: jest.Mock; updateMany: jest.Mock };
};

const store = createPrismaImportStore({
  userId: "u1",
  workspaceId: "w1",
  source: "TODOIST" as never,
  importRunId: "run1",
});
const task = {
  title: "T",
  description: null,
  dueDate: null,
  deadline: null,
  estimatedMinutes: null,
  priorityLevel: null,
  recurrenceRule: null,
  externalId: "x1",
  projectExternalId: null,
  sourceUpdatedAt: null,
} as never;
const refs = (projectId: string | null) =>
  ({ projectId, stageId: null, tagIds: [] }) as never;

beforeEach(() => {
  jest.clearAllMocks();
  db.project.findFirst.mockResolvedValue({ id: "found" });
});

describe("a re-import and the Roadmap stage link", () => {
  it("a task that the import moves to another project leaves its stage", async () => {
    db.task.findFirst.mockResolvedValue({
      id: "t1",
      projectId: "old",
      isMilestone: false,
    });
    await store.writeTask("t1", task, refs("new"));
    expect(db.task.update.mock.calls[0][0].data).toMatchObject({
      projectId: "new",
      roadmapStageId: null,
    });
    expect(db.task.updateMany).not.toHaveBeenCalled();
  });

  it("a task that stays in its project keeps the link", async () => {
    db.task.findFirst.mockResolvedValue({
      id: "t1",
      projectId: "same",
      isMilestone: false,
    });
    await store.writeTask("t1", task, refs("same"));
    expect(db.task.update.mock.calls[0][0].data).not.toHaveProperty(
      "roadmapStageId"
    );
  });

  it("a stage that the import moves frees the steps under it", async () => {
    db.task.findFirst.mockResolvedValue({
      id: "stage",
      projectId: "old",
      isMilestone: true,
    });
    await store.writeTask("stage", task, refs(null));
    expect(db.task.updateMany).toHaveBeenCalledWith({
      where: { roadmapStageId: "stage" },
      data: { roadmapStageId: null },
    });
  });
});
