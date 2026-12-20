import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import {
  RoadmapError,
  getRoadmap,
  parsePref,
  setRoadmap,
} from "../service";

const db = {
  project: { findFirst: jest.fn(), findMany: jest.fn() },
  task: { findMany: jest.fn() },
  goal: { findMany: jest.fn() },
  userRoadmapPref: { findUnique: jest.fn(), upsert: jest.fn() },
};

jest.mock("@/lib/prisma", () => ({
  get prisma() {
    return db;
  },
}));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

const workspace = {
  enabled: true,
  workspaceId: "ws-1",
  workspaceKind: WorkspaceKind.PERSONAL,
  role: WorkspaceRole.OWNER,
  dataScope: { mode: "workspace" as const, workspaceId: "ws-1" },
};

const at = (n: number) => new Date(2026, 11, n);
const task = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: id,
  status: "todo",
  projectId: "p1",
  goalId: null,
  isMilestone: false,
  roadmapOrder: null,
  createdAt: at(1),
  dependsOn: null,
  parts: [],
  dependents: [],
  ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  db.userRoadmapPref.findUnique.mockResolvedValue(null);
  db.userRoadmapPref.upsert.mockResolvedValue({});
});

describe("getRoadmap, source project", () => {
  it("makes the milestone tasks the stages, with their steps and dependents as pills", async () => {
    db.project.findFirst.mockResolvedValue({ id: "p1", name: "Launch" });
    db.task.findMany.mockResolvedValue([
      task("m1", { isMilestone: true, status: "completed", createdAt: at(1) }),
      task("loose", { createdAt: at(2) }),
      task("m2", {
        isMilestone: true,
        createdAt: at(3),
        parts: [{ id: "s1", title: "Draft", done: true }],
        dependents: [
          { id: "d1", title: "Review", status: "todo", projectId: "p1" },
          { id: "d2", title: "Elsewhere", status: "todo", projectId: "p2" },
        ],
      }),
      task("m3", {
        isMilestone: true,
        createdAt: at(4),
        dependsOn: { status: "todo", trashedAt: null },
      }),
    ]);
    const view = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    expect(view.title).toBe("Launch");
    expect(view.stages.map((s) => `${s.id}:${s.status}`)).toEqual([
      "m1:done",
      "m2:current",
      "m3:blocked",
    ]);
    expect(view.stages[1].pills).toEqual([
      { id: "s1", title: "Draft", done: true },
      { id: "d1", title: "Review", done: false },
    ]);
    expect(view.currentId).toBe("m2");
  });

  it("a blocker that is done or trashed does not block", async () => {
    db.project.findFirst.mockResolvedValue({ id: "p1", name: "Launch" });
    db.task.findMany.mockResolvedValue([
      task("m1", {
        isMilestone: true,
        dependsOn: { status: "completed", trashedAt: null },
      }),
      task("m2", {
        isMilestone: true,
        createdAt: at(2),
        dependsOn: { status: "todo", trashedAt: at(1) },
      }),
    ]);
    const view = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    expect(view.stages.map((s) => s.status)).toEqual(["current", "next"]);
  });

  it("needs a project, and a project of another workspace is not found", async () => {
    await expect(
      getRoadmap("u1", workspace, { source: "project" })
    ).rejects.toMatchObject({ status: 400, code: "project_required" });
    db.project.findFirst.mockResolvedValue(null);
    await expect(
      getRoadmap("u1", workspace, { source: "project", projectId: "nope" })
    ).rejects.toBeInstanceOf(RoadmapError);
  });

  it("applies the saved look, the pin and the order", async () => {
    db.project.findFirst.mockResolvedValue({ id: "p1", name: "Launch" });
    db.task.findMany.mockResolvedValue([
      task("m1", { isMilestone: true, createdAt: at(1) }),
      task("m2", { isMilestone: true, createdAt: at(2) }),
    ]);
    db.userRoadmapPref.findUnique.mockResolvedValue({
      styles: { m2: 5, m1: 99 },
      pinnedId: "m2",
      order: ["m2", "m1"],
    });
    const view = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    expect(view.stages.map((s) => [s.id, s.status, s.style, s.styleSet])).toEqual([
      ["m2", "current", 5, true],
      ["m1", "next", 2, false],
    ]);
    expect(view.stages[0].pinned).toBe(true);
  });
});

describe("getRoadmap, sources projects and goals", () => {
  it("a project is done when all its tasks are, blocked when every open one waits", async () => {
    db.project.findMany.mockResolvedValue([
      { id: "pa", name: "A" },
      { id: "pb", name: "B" },
      { id: "pc", name: "C" },
      { id: "pd", name: "D" },
    ]);
    db.task.findMany.mockResolvedValue([
      task("a1", { projectId: "pa", status: "completed" }),
      task("b1", {
        projectId: "pb",
        dependsOn: { status: "todo", trashedAt: null },
      }),
      task("c1", { projectId: "pc" }),
      task("c2", { projectId: "pc", isMilestone: true, status: "completed" }),
    ]);
    const view = await getRoadmap("u1", workspace, { source: "projects" });
    expect(view.stages.map((s) => `${s.title}:${s.status}`)).toEqual([
      "A:done",
      "B:blocked",
      "C:current",
      "D:next",
    ]);
    // C has a milestone, so its pill is the milestone and not the open task.
    expect(view.stages[2].pills.map((p) => p.id)).toEqual(["c2"]);
    // D has no tasks: not done.
    expect(view.stages[3].totalCount).toBe(0);
  });

  it("a goal lists its linked tasks as pills, open first; an achieved goal is done", async () => {
    db.goal.findMany.mockResolvedValue([
      { id: "g1", title: "Run 10k", status: "active" },
      { id: "g2", title: "Learn German", status: "achieved" },
    ]);
    db.task.findMany.mockResolvedValue([
      task("t1", { goalId: "g1", status: "completed" }),
      task("t2", { goalId: "g1" }),
    ]);
    const view = await getRoadmap("u1", workspace, { source: "goals" });
    expect(view.stages.map((s) => `${s.title}:${s.status}`)).toEqual([
      "Run 10k:current",
      "Learn German:done",
    ]);
    expect(view.stages[0].pills.map((p) => p.id)).toEqual(["t2", "t1"]);
  });
});

describe("setRoadmap", () => {
  const stages = () => {
    db.project.findMany.mockResolvedValue([
      { id: "pa", name: "A" },
      { id: "pb", name: "B" },
    ]);
    db.task.findMany.mockResolvedValue([
      task("a1", { projectId: "pa", status: "completed" }),
      task("b1", { projectId: "pb" }),
    ]);
  };

  it("pins, sets a look and orders, saving only ids that are stages", async () => {
    stages();
    db.userRoadmapPref.findUnique.mockResolvedValue({
      styles: { gone: 2 },
      pinnedId: "gone",
      order: ["gone"],
    });
    await setRoadmap("u1", workspace, {
      source: "projects",
      pin: "pb",
      styles: { pa: 4 },
      order: ["pb", "pa"],
    });
    expect(db.userRoadmapPref.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_scope: { userId: "u1", scope: "projects" } },
        update: { styles: { pa: 4 }, pinnedId: "pb", order: ["pb", "pa"] },
      })
    );
  });

  it("a null style resets the stage; a null pin unpins", async () => {
    stages();
    db.userRoadmapPref.findUnique.mockResolvedValue({
      styles: { pa: 4, pb: 2 },
      pinnedId: "pb",
      order: [],
    });
    await setRoadmap("u1", workspace, {
      source: "projects",
      pin: null,
      styles: { pa: null },
    });
    expect(db.userRoadmapPref.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { styles: { pb: 2 }, pinnedId: null, order: [] },
      })
    );
  });

  it.each([
    [{ pin: "ghost" }, "unknown_stage"],
    [{ pin: "pa" }, "stage_done"],
    [{ styles: { ghost: 2 } }, "unknown_stage"],
    [{ styles: { pb: 7 } }, "bad_style"],
    [{ order: ["pa", "pa"] }, "duplicate_stage"],
    [{ order: ["ghost"] }, "unknown_stage"],
  ])("refuses %j with %s and saves nothing", async (change, code) => {
    stages();
    await expect(
      setRoadmap("u1", workspace, { source: "projects", ...change })
    ).rejects.toMatchObject({ code });
    expect(db.userRoadmapPref.upsert).not.toHaveBeenCalled();
  });
});

describe("parsePref", () => {
  it("reads a damaged JSON column without throwing", () => {
    expect(parsePref(null)).toEqual({ styles: {}, pinnedId: null, order: [] });
    expect(
      parsePref({ styles: [1, 2], pinnedId: null, order: "x" })
    ).toEqual({ styles: {}, pinnedId: null, order: [] });
    expect(
      parsePref({ styles: { a: 3, b: 12 }, pinnedId: "a", order: ["a", 5] })
    ).toEqual({ styles: { a: 3 }, pinnedId: "a", order: ["a"] });
  });
});
