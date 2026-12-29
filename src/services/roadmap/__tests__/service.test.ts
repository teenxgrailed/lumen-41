import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { STAGE_LOOKS } from "@/lib/needt3/roadmap-stages";

import {
  RoadmapError,
  getRoadmap,
  makeStages,
  parsePref,
  setRoadmap,
} from "../service";

const db = {
  project: { findFirst: jest.fn(), findMany: jest.fn() },
  task: {
    findMany: jest.fn(),
    update: jest.fn((a: unknown) => a),
    create: jest.fn(),
    updateMany: jest.fn(),
  },
  goal: { findMany: jest.fn() },
  page: { findFirst: jest.fn() },
  userRoadmapPref: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    upsert: jest.fn(),
  },
  $transaction: jest.fn(),
};

const markdown = { text: "" };
jest.mock("@/lib/pages/export-markdown", () => ({
  pageToMarkdown: () => markdown.text,
}));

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
  completedAt: null,
  dependsOnId: null,
  dependsOn: null,
  parts: [],
  dependents: [],
  ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  markdown.text = "";
  db.task.create.mockResolvedValue({ id: "new-stage" });
  db.userRoadmapPref.findUnique.mockResolvedValue(null);
  db.userRoadmapPref.findMany.mockResolvedValue([]);
  db.userRoadmapPref.upsert.mockResolvedValue({});
  db.task.update.mockImplementation((a: unknown) => a);
  db.$transaction.mockResolvedValue([]);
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
          // The next stage waits on this one: it is a stage, not a step.
          {
            id: "m3",
            title: "m3",
            status: "todo",
            projectId: "p1",
            isMilestone: true,
          },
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
      { id: "s1", title: "Draft", done: true, via: "part" },
      { id: "d1", title: "Review", done: false, via: "waits" },
    ]);
    expect(view.currentId).toBe("m2");
  });

  it("shows the tasks linked to a stage as pills, once each, and only links to a stage of this project", async () => {
    db.project.findFirst.mockResolvedValue({ id: "p1", name: "Launch" });
    db.task.findMany.mockResolvedValue([
      task("m1", { isMilestone: true, createdAt: at(1) }),
      task("m2", {
        isMilestone: true,
        createdAt: at(2),
        parts: [{ id: "s1", title: "Draft", done: false }],
        dependents: [
          // Linked AND waiting: one pill, the link wins.
          { id: "l1", title: "l1", status: "todo", projectId: "p1" },
          { id: "w1", title: "w1", status: "todo", projectId: "p1" },
        ],
      }),
      task("l1", { roadmapStageId: "m2", createdAt: at(3) }),
      task("l2", {
        roadmapStageId: "m2",
        status: "completed",
        createdAt: at(4),
      }),
      // A link to a task that is not a stage, or to a stage of another project, shows nowhere.
      task("x1", { roadmapStageId: "loose", createdAt: at(5) }),
      task("loose", { createdAt: at(6) }),
      task("x2", { roadmapStageId: "other-project-stage", createdAt: at(7) }),
    ]);
    const view = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    expect(view.stages[1].pills).toEqual([
      { id: "s1", title: "Draft", done: false, via: "part" },
      {
        id: "l1",
        title: "l1",
        done: false,
        via: "linked",
        roadmapStageId: "m2",
      },
      {
        id: "l2",
        title: "l2",
        done: true,
        via: "linked",
        roadmapStageId: "m2",
      },
      { id: "w1", title: "w1", done: false, via: "waits" },
    ]);
    expect(view.stages[1].totalCount).toBe(4);
    expect(view.stages[1].doneCount).toBe(1);
    expect(view.stages[0].pills).toEqual([]);
  });

  it("a task linked to stage B that waits on stage A shows under B only, and counts there only", async () => {
    db.project.findFirst.mockResolvedValue({ id: "p1", name: "Launch" });
    db.task.findMany.mockResolvedValue([
      task("a", {
        isMilestone: true,
        createdAt: at(1),
        dependents: [
          // Linked to b: the link wins.
          {
            id: "t1",
            title: "t1",
            status: "todo",
            projectId: "p1",
            roadmapStageId: "b",
          },
          // No link: still shown under the stage it waits on.
          { id: "t2", title: "t2", status: "todo", projectId: "p1" },
          // Linked to a stage that is gone: no link, so it still waits here.
          {
            id: "t3",
            title: "t3",
            status: "todo",
            projectId: "p1",
            roadmapStageId: "trashed-stage",
          },
        ],
      }),
      task("b", { isMilestone: true, createdAt: at(2) }),
      task("t1", { roadmapStageId: "b", dependsOnId: "a", createdAt: at(3) }),
    ]);
    const view = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    expect(view.stages[0].pills.map((p) => p.id)).toEqual(["t2", "t3"]);
    expect(view.stages[0].totalCount).toBe(2);
    expect(view.stages[1].pills.map((p) => [p.id, p.via])).toEqual([
      ["t1", "linked"],
    ]);
    expect(view.stages[1].totalCount).toBe(1);
  });

  it("a link to a stage that is back from the trash shows again, unless the task was linked elsewhere since", async () => {
    db.project.findFirst.mockResolvedValue({ id: "p1", name: "Launch" });
    const rows = (stageLive: boolean) => [
      task("m1", { isMilestone: true, createdAt: at(1) }),
      ...(stageLive
        ? [task("m2", { isMilestone: true, createdAt: at(2) })]
        : []),
      task("back", { roadmapStageId: "m2", createdAt: at(3) }),
      task("moved", { roadmapStageId: "m1", createdAt: at(4) }),
    ];
    // m2 in the trash: the read does not return it, so its steps show nowhere.
    db.task.findMany.mockResolvedValue(rows(false));
    let view = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    expect(view.stages).toHaveLength(1);
    expect(view.stages[0].pills.map((p) => p.id)).toEqual(["moved"]);
    // Restored: the link was never cleared, so its task is back under it.
    db.task.findMany.mockResolvedValue(rows(true));
    view = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    expect(view.stages[1].pills.map((p) => p.id)).toEqual(["back"]);
    expect(view.stages[0].pills.map((p) => p.id)).toEqual(["moved"]);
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

  it("a blocked stage says which open task it waits on", async () => {
    db.project.findFirst.mockResolvedValue({ id: "p1", name: "Launch" });
    db.task.findMany.mockResolvedValue([
      task("m1", {
        isMilestone: true,
        dependsOnId: "x",
        dependsOn: {
          id: "x",
          title: "Sign the lease",
          status: "in_progress",
          trashedAt: null,
        },
      }),
      task("m2", {
        isMilestone: true,
        createdAt: at(2),
        dependsOnId: "m1",
        dependsOn: { id: "m1", title: "m1", status: "todo", trashedAt: null },
      }),
    ]);
    const view = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    // Every open stage waits: the first one still glows, and says why.
    expect(view.stages.map((s) => s.status)).toEqual(["current", "blocked"]);
    expect(view.stages[0].blockedBy).toEqual({
      id: "x",
      title: "Sign the lease",
    });
    expect(view.stages[1].blockedBy).toEqual({ id: "m1", title: "m1" });
  });

  it("a stage whose blocker is done says nothing", async () => {
    db.project.findFirst.mockResolvedValue({ id: "p1", name: "Launch" });
    db.task.findMany.mockResolvedValue([
      task("m1", {
        isMilestone: true,
        dependsOnId: "x",
        dependsOn: {
          id: "x",
          title: "X",
          status: "completed",
          trashedAt: null,
        },
      }),
    ]);
    const view = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    expect(view.stages[0].blockedBy).toBeNull();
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
    expect(
      view.stages.map((s) => [s.id, s.status, s.style, s.styleSet])
    ).toEqual([
      ["m2", "current", 5, true],
      ["m1", "next", STAGE_LOOKS[1], false],
    ]);
    expect(view.stages[0].pinned).toBe(true);
  });
});

describe("getRoadmap, source project: board, order, steps", () => {
  it("orders the stages by the dependsOnId chain, not by creation", async () => {
    db.project.findFirst.mockResolvedValue({ id: "p1", name: "Launch" });
    // Created c, a, b; but a waits on nothing, b on a, c on b.
    db.task.findMany.mockResolvedValue([
      task("c", { isMilestone: true, createdAt: at(1), dependsOnId: "b" }),
      task("a", { isMilestone: true, createdAt: at(2) }),
      task("b", { isMilestone: true, createdAt: at(3), dependsOnId: "a" }),
    ]);
    const view = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    expect(view.stages.map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(view.stages.map((s) => s.number)).toEqual(["01", "02", "03"]);
  });

  it("flags a stage whose steps are all done but which is still open", async () => {
    db.project.findFirst.mockResolvedValue({ id: "p1", name: "Launch" });
    db.task.findMany.mockResolvedValue([
      task("m1", {
        isMilestone: true,
        parts: [
          { id: "s1", title: "Draft", done: true },
          { id: "s2", title: "Review", done: true },
        ],
      }),
      task("m2", {
        isMilestone: true,
        createdAt: at(2),
        parts: [
          { id: "s3", title: "Ship", done: true },
          { id: "s4", title: "Tell", done: false },
        ],
      }),
      task("m3", { isMilestone: true, createdAt: at(3) }),
    ]);
    const view = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    expect(view.stages.map((s) => [s.id, s.stepsDone])).toEqual([
      ["m1", true],
      ["m2", false],
      ["m3", false],
    ]);
  });

  it("counts every step even when the pills drawn are capped", async () => {
    db.project.findFirst.mockResolvedValue({ id: "p1", name: "Launch" });
    const parts = Array.from({ length: 14 }, (_, i) => ({
      id: `s${i}`,
      title: `s${i}`,
      done: i < 12,
    }));
    db.task.findMany.mockResolvedValue([
      task("m1", { isMilestone: true, parts }),
    ]);
    const view = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    expect(view.stages[0].pills).toHaveLength(12);
    expect(view.stages[0]).toMatchObject({
      doneCount: 12,
      totalCount: 14,
      stepsDone: false,
    });
  });

  it("reads where we are from the plan board named in the description", async () => {
    db.project.findFirst.mockResolvedValue({
      id: "p1",
      name: "Launch",
      description: "Launch the thing\nplan-page: pg_12345678",
    });
    db.task.findMany.mockResolvedValue([task("m1", { isMilestone: true })]);
    db.page.findFirst.mockResolvedValue({
      title: "Plan · Launch",
      isPrivate: false,
      userId: "u1",
      blocks: [],
    });
    markdown.text = [
      "# Plan · Launch",
      "## Log",
      "- 2026-12-01 · add · 3 milestones",
      "### Handoff 2026-12-02",
      "- next session should: wire the billing webhook",
    ].join("\n");
    const view = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    expect(view.planPageId).toBe("pg_12345678");
    expect(view.whereWeAre).toBe("wire the billing webhook");
    expect(db.page.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "pg_12345678", trashedAt: null }),
      })
    );
  });

  it("shows nothing without a plan-page, and survives an unreadable page", async () => {
    db.project.findFirst.mockResolvedValue({
      id: "p1",
      name: "Launch",
      description: "no board here",
    });
    db.task.findMany.mockResolvedValue([task("m1", { isMilestone: true })]);
    const none = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    expect(none.planPageId).toBeNull();
    expect(none.whereWeAre).toBeNull();
    expect(db.page.findFirst).not.toHaveBeenCalled();

    db.project.findFirst.mockResolvedValue({
      id: "p1",
      name: "Launch",
      description: "plan-page: pg_12345678",
    });
    db.page.findFirst.mockRejectedValue(new Error("db down"));
    const broken = await getRoadmap("u1", workspace, {
      source: "project",
      projectId: "p1",
    });
    expect(broken.planPageId).toBe("pg_12345678");
    expect(broken.whereWeAre).toBeNull();
    expect(broken.stages).toHaveLength(1);
  });
});

describe("getRoadmap, source projects: lanes", () => {
  it("is one lane per project: current stage, next stage, progress; no chain between projects", async () => {
    db.project.findMany.mockResolvedValue([
      { id: "pa", name: "A" },
      { id: "pb", name: "B" },
      { id: "pc", name: "C" },
    ]);
    db.task.findMany.mockResolvedValue([
      // A: stage 1 done (closed 1 Dec), stage 2 current, stage 3 next.
      task("a1", {
        projectId: "pa",
        isMilestone: true,
        status: "completed",
        completedAt: at(1),
        createdAt: at(1),
      }),
      task("a2", {
        projectId: "pa",
        isMilestone: true,
        createdAt: at(2),
        dependsOnId: "a1",
      }),
      task("a3", {
        projectId: "pa",
        isMilestone: true,
        createdAt: at(3),
        dependsOnId: "a2",
        dependsOn: { status: "todo", trashedAt: null },
      }),
      task("a4", { projectId: "pa" }),
      // B: no milestones, two open tasks and one done.
      task("b1", { projectId: "pb" }),
      task("b2", { projectId: "pb" }),
      task("b3", { projectId: "pb", status: "completed" }),
      // C: every stage done.
      task("c1", { projectId: "pc", isMilestone: true, status: "completed" }),
    ]);
    const view = await getRoadmap("u1", workspace, { source: "projects" });
    expect(view.stages).toEqual([]);
    expect(view.lanes).toHaveLength(3);
    const [a, b, c] = view.lanes;
    expect(a).toMatchObject({
      projectId: "pa",
      name: "A",
      hasStages: true,
      done: 1,
      total: 3,
      openTasks: 3,
      next: { id: "a3", title: "a3" },
    });
    expect(a.current).toMatchObject({
      id: "a2",
      title: "a2",
      since: at(1).toISOString(),
    });
    expect(a.current?.days).toBeGreaterThanOrEqual(0);
    expect(b).toMatchObject({
      hasStages: false,
      current: null,
      next: null,
      done: 0,
      total: 0,
      openTasks: 2,
    });
    expect(c).toMatchObject({
      hasStages: true,
      current: null,
      done: 1,
      total: 1,
    });
  });

  it("a project's own pin and order decide its lane", async () => {
    db.project.findMany.mockResolvedValue([{ id: "pa", name: "A" }]);
    db.task.findMany.mockResolvedValue([
      task("a1", { projectId: "pa", isMilestone: true, createdAt: at(1) }),
      task("a2", { projectId: "pa", isMilestone: true, createdAt: at(2) }),
    ]);
    db.userRoadmapPref.findMany.mockResolvedValue([
      { scope: "project:pa", styles: {}, pinnedId: "a2", order: ["a2", "a1"] },
    ]);
    const view = await getRoadmap("u1", workspace, { source: "projects" });
    expect(view.lanes[0].current?.id).toBe("a2");
    expect(view.lanes[0].next).toEqual({ id: "a1", title: "a1" });
  });

  it("orders lanes with a current stage first, then by latest activity; flags archived and empty ones", async () => {
    db.project.findMany.mockResolvedValue([
      { id: "pa", name: "Quiet", status: "active", updatedAt: at(2) },
      { id: "pb", name: "Busy", status: "active", updatedAt: at(3) },
      { id: "pc", name: "Staged", status: "active", updatedAt: at(1) },
      { id: "pd", name: "Old", status: "archived", updatedAt: at(1) },
      { id: "pe", name: "Blank", status: "active", updatedAt: at(5) },
    ]);
    db.task.findMany.mockResolvedValue([
      task("a1", { projectId: "pa", updatedAt: at(4) }),
      task("b1", { projectId: "pb", updatedAt: at(9) }),
      task("c1", {
        projectId: "pc",
        isMilestone: true,
        updatedAt: at(1),
      }),
      task("d1", { projectId: "pd", updatedAt: at(1) }),
    ]);
    const view = await getRoadmap("u1", workspace, { source: "projects" });
    expect(view.lanes.map((l) => l.name)).toEqual([
      "Staged",
      "Busy",
      "Blank",
      "Quiet",
      "Old",
    ]);
    const by = (name: string) => view.lanes.find((l) => l.name === name)!;
    expect(by("Old").archived).toBe(true);
    expect(by("Blank")).toMatchObject({ empty: true, archived: false });
    expect(by("Busy").empty).toBe(false);
    expect(by("Busy").lastActivity).toBe(at(9).toISOString());
  });

  it("a project without stages shows its next 1-3 open tasks, due soonest first", async () => {
    db.project.findMany.mockResolvedValue([
      { id: "pa", name: "A", status: "active", updatedAt: at(1) },
    ]);
    db.task.findMany.mockResolvedValue([
      task("a1", { projectId: "pa", createdAt: at(1) }),
      task("a2", { projectId: "pa", createdAt: at(2), dueDate: at(20) }),
      task("a3", { projectId: "pa", createdAt: at(3), dueDate: at(10) }),
      task("a4", { projectId: "pa", createdAt: at(4), dueDate: at(15) }),
      task("a5", { projectId: "pa", status: "completed", dueDate: at(2) }),
    ]);
    const [lane] = (await getRoadmap("u1", workspace, { source: "projects" }))
      .lanes;
    expect(lane.nextTasks.map((t) => t.id)).toEqual(["a3", "a4", "a2"]);
    expect(lane.openTasks).toBe(4);
  });

  it("no projects, no lanes", async () => {
    db.project.findMany.mockResolvedValue([]);
    const view = await getRoadmap("u1", workspace, { source: "projects" });
    expect(view.lanes).toEqual([]);
  });
});

describe("getRoadmap, source goals", () => {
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
  it("refuses All projects: it is lanes, nothing to pin or reorder", async () => {
    await expect(
      setRoadmap("u1", workspace, { source: "projects", pin: "pa" })
    ).rejects.toMatchObject({ status: 400, code: "lanes_read_only" });
    expect(db.userRoadmapPref.upsert).not.toHaveBeenCalled();
  });

  const stages = () => {
    db.goal.findMany.mockResolvedValue([
      { id: "pa", title: "A", status: "achieved" },
      { id: "pb", title: "B", status: "active" },
    ]);
    db.task.findMany.mockResolvedValue([task("b1", { goalId: "pb" })]);
  };

  it("pins, sets a look and orders, saving only ids that are stages", async () => {
    stages();
    db.userRoadmapPref.findUnique.mockResolvedValue({
      styles: { gone: 2 },
      pinnedId: "gone",
      order: ["gone"],
    });
    await setRoadmap("u1", workspace, {
      source: "goals",
      pin: "pb",
      styles: { pa: 4 },
      order: ["pb", "pa"],
    });
    expect(db.userRoadmapPref.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_scope: { userId: "u1", scope: "goals" } },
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
      source: "goals",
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
      setRoadmap("u1", workspace, { source: "goals", ...change })
    ).rejects.toMatchObject({ code });
    expect(db.userRoadmapPref.upsert).not.toHaveBeenCalled();
  });
});

describe("parsePref", () => {
  it("reads a damaged JSON column without throwing", () => {
    expect(parsePref(null)).toEqual({ styles: {}, pinnedId: null, order: [] });
    expect(parsePref({ styles: [1, 2], pinnedId: null, order: "x" })).toEqual({
      styles: {},
      pinnedId: null,
      order: [],
    });
    expect(
      parsePref({ styles: { a: 3, b: 12 }, pinnedId: "a", order: ["a", 5] })
    ).toEqual({ styles: { a: 3 }, pinnedId: "a", order: ["a"] });
  });
});

describe("makeStages", () => {
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    isMilestone: false,
    roadmapOrder: null,
    dependsOnId: null,
    ...over,
  });
  const project = (description: string | null) =>
    db.project.findFirst.mockResolvedValue({ id: "p1", description });

  beforeEach(() => {
    db.task.updateMany.mockResolvedValue({ count: 1 });
    db.$transaction.mockImplementation(async (fn: unknown) =>
      typeof fn === "function"
        ? (fn as (tx: unknown) => unknown)({ task: db.task })
        : []
    );
  });

  /** What each guarded write sets, in order. */
  const marked = () =>
    db.task.updateMany.mock.calls.map(([a]) => [a.where.id, a.data]);

  it("board: the chained tasks become stages in chain order, in one transaction", async () => {
    project("goal\nplan-page: pg_12345678");
    // Reads: first the project's rows, then getRoadmap's own reads.
    db.task.findMany.mockResolvedValueOnce([
      row("loose"),
      row("c", { dependsOnId: "b" }),
      row("a"),
      row("b", { dependsOnId: "a" }),
    ]);
    db.task.findMany.mockResolvedValue([]);
    const out = await makeStages("u1", workspace, { projectId: "p1" });
    expect(out.from).toBe("board");
    expect(out.marked).toBe(3);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(marked()).toEqual([
      ["a", { isMilestone: true, roadmapOrder: 0, roadmapStageId: null }],
      ["b", { isMilestone: true, roadmapOrder: 1, roadmapStageId: null }],
      ["c", { isMilestone: true, roadmapOrder: 2, roadmapStageId: null }],
    ]);
  });

  it("board: refused without a plan-page, and without a chain", async () => {
    project("no board");
    db.task.findMany.mockResolvedValue([row("a"), row("b")]);
    await expect(
      makeStages("u1", workspace, { projectId: "p1" })
    ).rejects.toMatchObject({ code: "no_board" });
    project("plan-page: pg_12345678");
    await expect(
      makeStages("u1", workspace, { projectId: "p1" })
    ).rejects.toMatchObject({ code: "no_chain" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("picked: the given tasks in the given order, after the stages that already have an order", async () => {
    project(null);
    db.task.findMany.mockResolvedValueOnce([
      row("m1", { isMilestone: true, roadmapOrder: 4 }),
      row("x"),
      row("y"),
    ]);
    db.task.findMany.mockResolvedValue([]);
    const out = await makeStages("u1", workspace, {
      projectId: "p1",
      taskIds: ["y", "x", "m1", "y"],
    });
    expect(out).toMatchObject({ from: "picked", marked: 2 });
    // A task that becomes a stage leaves the stage it was linked to.
    expect(marked()).toEqual([
      ["y", { isMilestone: true, roadmapOrder: 5, roadmapStageId: null }],
      ["x", { isMilestone: true, roadmapOrder: 6, roadmapStageId: null }],
    ]);
  });

  it("two overlapping saves: a task that is no longer free rolls the whole write back", async () => {
    project(null);
    db.task.findMany.mockResolvedValueOnce([row("x"), row("y")]);
    db.task.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await expect(
      makeStages("u1", workspace, { projectId: "p1", taskIds: ["x", "y"] })
    ).rejects.toMatchObject({ status: 409, code: "changed" });
    // The guard names what the task must still be.
    expect(db.task.updateMany.mock.calls[0][0].where).toMatchObject({
      id: "x",
      projectId: "p1",
      isMilestone: false,
      trashedAt: null,
      isArchived: false,
    });
  });

  it("refuses a task that is not an open task of the project, and writes nothing", async () => {
    project(null);
    db.task.findMany.mockResolvedValue([row("x")]);
    await expect(
      makeStages("u1", workspace, { projectId: "p1", taskIds: ["x", "ghost"] })
    ).rejects.toMatchObject({ status: 400, code: "not_project_tasks" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("a project of another workspace is not found", async () => {
    db.project.findFirst.mockResolvedValue(null);
    await expect(
      makeStages("u1", workspace, { projectId: "nope" })
    ).rejects.toMatchObject({ status: 404 });
  });

  it("nothing new to mark is not an error", async () => {
    project(null);
    db.task.findMany.mockResolvedValueOnce([row("m1", { isMilestone: true })]);
    db.task.findMany.mockResolvedValue([]);
    const out = await makeStages("u1", workspace, {
      projectId: "p1",
      taskIds: ["m1"],
    });
    expect(out.marked).toBe(0);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("makeStages, groups", () => {
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    status: "todo",
    isMilestone: false,
    roadmapOrder: null,
    roadmapStageId: null,
    dependsOnId: null,
    ...over,
  });
  const project = () =>
    db.project.findFirst.mockResolvedValue({ id: "p1", description: null });

  /** Reads: the project's rows, the tasks of the groups, then getRoadmap's own. */
  const reads = (all: unknown[], inGroups: unknown[]) => {
    db.task.findMany.mockResolvedValueOnce(all);
    db.task.findMany.mockResolvedValueOnce(inGroups);
    db.task.findMany.mockResolvedValue([]);
  };

  beforeEach(() => {
    db.task.updateMany.mockImplementation(
      async (a: { where: { id: { in: string[] } } }) => ({
        count: a.where.id.in.length,
      })
    );
    db.$transaction.mockImplementation(async (fn: unknown) =>
      typeof fn === "function"
        ? (fn as (tx: unknown) => unknown)({ task: db.task })
        : []
    );
  });

  it("makes a new stage per group and links each task to it, in one transaction", async () => {
    project();
    db.task.create
      .mockResolvedValueOnce({ id: "stage-a" })
      .mockResolvedValueOnce({ id: "stage-b" });
    const tasks = [row("a"), row("b"), row("c")];
    reads([row("m0", { isMilestone: true, roadmapOrder: 2 }), ...tasks], tasks);
    const out = await makeStages("u1", workspace, {
      projectId: "p1",
      groups: [
        { title: "This week", taskIds: ["a", "b"] },
        { title: "Empty", taskIds: [] },
        { title: " Next week ", taskIds: ["c"] },
      ],
    });
    expect(out).toMatchObject({ from: "groups", created: 2, linked: 3 });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    const made = db.task.create.mock.calls.map(([a]) => a.data);
    expect(
      made.map((d: Record<string, unknown>) => [d.title, d.roadmapOrder])
    ).toEqual([
      ["This week", 3],
      ["Next week", 4],
    ]);
    expect(made[0]).toMatchObject({
      isMilestone: true,
      projectId: "p1",
      userId: "u1",
      workspaceId: "ws-1",
      isAutoScheduled: false,
    });
    const writes = db.task.updateMany.mock.calls.map(([a]) => a);
    expect(writes.map((w) => [w.where.id.in, w.data])).toEqual([
      [["a", "b"], { roadmapStageId: "stage-a" }],
      [["c"], { roadmapStageId: "stage-b" }],
    ]);
    // Guarded on what the tasks are now: open, this project, not a stage, no live link.
    expect(writes[0].where).toMatchObject({
      projectId: "p1",
      isMilestone: false,
      trashedAt: null,
      isArchived: false,
      status: { not: "completed" },
    });
    expect(JSON.stringify(writes[0].where.OR)).toContain("roadmapStageId");
  });

  it("refuses a task in two groups, a done or foreign task, a stage and a task that is already a step", async () => {
    project();
    const go = (groups: { title: string; taskIds: string[] }[]) =>
      makeStages("u1", workspace, { projectId: "p1", groups });
    db.task.findMany.mockResolvedValue([]);
    await expect(
      go([
        { title: "A", taskIds: ["a"] },
        { title: "B", taskIds: ["a"] },
      ])
    ).rejects.toMatchObject({ code: "task_twice" });
    reads([], [row("a", { status: "completed" })]);
    await expect(go([{ title: "A", taskIds: ["a"] }])).rejects.toMatchObject({
      code: "not_project_tasks",
    });
    reads([], []);
    await expect(
      go([{ title: "A", taskIds: ["ghost"] }])
    ).rejects.toMatchObject({ code: "not_project_tasks" });
    reads([], [row("a", { isMilestone: true })]);
    await expect(go([{ title: "A", taskIds: ["a"] }])).rejects.toMatchObject({
      code: "task_is_stage",
    });
    reads(
      [row("s1", { isMilestone: true })],
      [row("a", { roadmapStageId: "s1" })]
    );
    await expect(go([{ title: "A", taskIds: ["a"] }])).rejects.toMatchObject({
      code: "task_linked",
    });
    expect(db.task.create).not.toHaveBeenCalled();
    expect(db.task.updateMany).not.toHaveBeenCalled();
  });

  it("a link to a stage that is trashed, archived, gone or in another project is no link", async () => {
    project();
    db.task.create.mockResolvedValue({ id: "stage-a" });
    // "dead" is not among the project's live tasks, so it is not a live stage.
    const stale = row("a", { roadmapStageId: "dead" });
    reads([stale], [stale]);
    const out = await makeStages("u1", workspace, {
      projectId: "p1",
      groups: [{ title: "A", taskIds: ["a"] }],
    });
    expect(out).toMatchObject({ created: 1, linked: 1 });
    expect(db.task.updateMany.mock.calls[0][0].data).toEqual({
      roadmapStageId: "stage-a",
    });
  });

  it("two overlapping saves: a task taken meanwhile rolls back the stage as well", async () => {
    project();
    db.task.create.mockResolvedValue({ id: "stage-a" });
    const t = row("a");
    reads([t], [t]);
    db.task.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      makeStages("u1", workspace, {
        projectId: "p1",
        groups: [{ title: "A", taskIds: ["a"] }],
      })
    ).rejects.toMatchObject({ status: 409, code: "changed" });
  });

  it("is not combined with taskIds", async () => {
    project();
    db.task.findMany.mockResolvedValue([]);
    await expect(
      makeStages("u1", workspace, {
        projectId: "p1",
        taskIds: ["a"],
        groups: [{ title: "A", taskIds: ["a"] }],
      })
    ).rejects.toMatchObject({ code: "groups_or_tasks" });
  });
});
