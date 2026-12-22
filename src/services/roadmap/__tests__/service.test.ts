import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { suggestRoadmap } from "@/lib/needt3/roadmap-suggest";

import {
  RoadmapError,
  getRoadmap,
  makeStages,
  parsePref,
  setRoadmap,
} from "../service";

const db = {
  project: { findFirst: jest.fn(), findMany: jest.fn() },
  task: { findMany: jest.fn(), update: jest.fn((a: unknown) => a) },
  goal: { findMany: jest.fn() },
  userSettings: { findUnique: jest.fn() },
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
      ["m1", "next", 2, false],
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

describe("getRoadmap, source project: tasks borrowed by an empty stage", () => {
  // Monday 21 Dec 2026, 10:30 in Zurich.
  const NOW = new Date("2026-12-21T09:30:00Z");
  const due = (day: string) => new Date(`${day}T00:00:00Z`);
  const read = async () => {
    db.project.findFirst.mockResolvedValue({ id: "p1", name: "Launch" });
    return getRoadmap("u1", workspace, { source: "project", projectId: "p1" });
  };

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate"] });
    db.userSettings.findUnique.mockResolvedValue({ timeZone: "Europe/Zurich" });
  });
  afterEach(() => jest.useRealTimers());

  it("shows the open tasks due in the stage's week, marked borrowed, and counts them", async () => {
    db.task.findMany.mockResolvedValue([
      task("m1", { isMilestone: true, dueDate: due("2026-12-24") }),
      task("a", { dueDate: due("2026-12-22"), createdAt: at(2) }),
      task("b", { dueDate: due("2026-12-23"), createdAt: at(3) }),
      task("later", { dueDate: due("2026-12-30"), createdAt: at(4) }),
      task("done", {
        dueDate: due("2026-12-22"),
        status: "completed",
        createdAt: at(5),
      }),
    ]);
    const view = await read();
    expect(view.stages[0].pills).toEqual([
      { id: "a", title: "a", done: false, borrowed: true },
      { id: "b", title: "b", done: false, borrowed: true },
    ]);
    expect(view.stages[0].totalCount).toBe(2);
    expect(view.stages[0].doneCount).toBe(0);
  });

  it("changes nothing: no write, no dependsOnId", async () => {
    db.task.findMany.mockResolvedValue([
      task("m1", { isMilestone: true, dueDate: due("2026-12-24") }),
      task("a", { dueDate: due("2026-12-22"), createdAt: at(2) }),
    ]);
    await read();
    expect(db.task.update).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.userRoadmapPref.upsert).not.toHaveBeenCalled();
  });

  it("a stage with steps or linked tasks keeps its own and borrows nothing", async () => {
    db.task.findMany.mockResolvedValue([
      task("m1", {
        isMilestone: true,
        dueDate: due("2026-12-24"),
        parts: [{ id: "s1", title: "Draft", done: false }],
      }),
      task("m2", {
        isMilestone: true,
        dueDate: due("2026-12-24"),
        createdAt: at(2),
        dependents: [
          { id: "d1", title: "Review", status: "todo", projectId: "p1" },
        ],
      }),
      task("d1", {
        dueDate: due("2026-12-22"),
        dependsOnId: "m2",
        createdAt: at(3),
      }),
      task("a", { dueDate: due("2026-12-22"), createdAt: at(4) }),
    ]);
    const view = await read();
    const pills = (id: string) =>
      view.stages.find((s) => s.id === id)?.pills.map((p) => p.id);
    expect(pills("m1")).toEqual(["s1"]);
    expect(pills("m2")).toEqual(["d1"]);
    expect(view.stages.flatMap((s) => s.pills).some((p) => p.borrowed)).toBe(
      false
    );
  });

  it("a done stage and a stage without a due date borrow nothing", async () => {
    db.task.findMany.mockResolvedValue([
      task("m1", {
        isMilestone: true,
        status: "completed",
        dueDate: due("2026-12-24"),
      }),
      task("m2", { isMilestone: true, createdAt: at(2) }),
      task("a", { dueDate: due("2026-12-22"), createdAt: at(3) }),
    ]);
    const view = await read();
    expect(view.stages.map((s) => s.pills.length)).toEqual([0, 0]);
  });

  it("an archived stage is not read, so it lends and takes nothing", async () => {
    // The read filters archived tasks out (baseTaskWhere): only m2 comes back.
    db.task.findMany.mockResolvedValue([
      task("m2", { isMilestone: true, dueDate: due("2026-12-24") }),
      task("a", { dueDate: due("2026-12-22"), createdAt: at(3) }),
    ]);
    const view = await read();
    expect(db.task.findMany.mock.calls[0][0].where).toMatchObject({
      isArchived: false,
    });
    expect(view.stages.map((s) => s.id)).toEqual(["m2"]);
    expect(view.stages[0].pills.map((p) => p.id)).toEqual(["a"]);
  });

  it("two stages in one week: the task goes under the first stage only", async () => {
    db.task.findMany.mockResolvedValue([
      task("m1", { isMilestone: true, dueDate: due("2026-12-23") }),
      task("m2", {
        isMilestone: true,
        dueDate: due("2026-12-24"),
        createdAt: at(2),
      }),
      task("a", { dueDate: due("2026-12-22"), createdAt: at(3) }),
    ]);
    const view = await read();
    expect(view.stages.map((s) => s.pills.map((p) => p.id))).toEqual([
      ["a"],
      [],
    ]);
  });

  it("reads the week in the person's zone, not in UTC", async () => {
    // Sun 27 Dec 23:30 in New York is already Monday 28 Dec in UTC.
    jest.setSystemTime(new Date("2026-12-28T04:30:00Z"));
    db.userSettings.findUnique.mockResolvedValue({
      timeZone: "America/New_York",
    });
    db.task.findMany.mockResolvedValue([
      task("m1", { isMilestone: true, dueDate: due("2026-12-27") }),
      task("a", { dueDate: due("2026-12-24"), createdAt: at(2) }),
      // Last Sunday: overdue there. Read in UTC (Monday 28 Dec) the stage
      // would be overdue too and take this task along.
      task("b", { dueDate: due("2026-12-20"), createdAt: at(3) }),
    ]);
    const view = await read();
    // Today is Sunday 27 Dec there: the stage is this week and so is "a".
    expect(view.stages[0].pills.map((p) => p.id)).toEqual(["a"]);
  });

  it("suggestion -> keep -> timeline: the stages list the tasks the suggestion listed", async () => {
    const dated = [
      ["x1", "2026-12-02"],
      ["x2", "2026-12-17"],
      ["t1", "2026-12-22"],
      ["t2", "2026-12-23"],
      ["t3", "2026-12-25"],
      ["n1", "2026-12-29"],
      ["n2", "2026-12-31"],
      ["w1", "2027-01-05"],
      ["w2", "2027-01-07"],
    ] as const;
    const suggestion = suggestRoadmap(
      dated.map(([id, day], i) => ({
        id,
        title: id,
        done: false,
        dueDate: day,
        blockedBy: null,
        createdAt: new Date(2026, 11, 1, 0, 0, i).toISOString(),
      })),
      { hasBoard: false, today: "2026-12-21" }
    );
    const leads = new Set(suggestion.taskIds);
    // "Keep as roadmap": the lead of each group becomes a stage; nothing else changes.
    db.task.findMany.mockResolvedValue(
      dated.map(([id, day], i) =>
        task(id, {
          isMilestone: leads.has(id),
          dueDate: due(day),
          createdAt: new Date(2026, 11, 1, 0, 0, i),
        })
      )
    );
    const view = await read();
    expect(view.stages.map((s) => s.id)).toEqual(
      suggestion.stages.map((s) => s.leadId)
    );
    for (const s of suggestion.stages) {
      const shown = s.pills.map((p) => p.id).filter((id) => id !== s.leadId);
      const got = view.stages.find((v) => v.id === s.leadId);
      expect(got?.pills.map((p) => p.id)).toEqual(shown);
      expect(got?.pills.every((p) => p.borrowed)).toBe(true);
    }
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
    expect(db.task.update.mock.calls.map(([a]) => a)).toEqual([
      { where: { id: "a" }, data: { isMilestone: true, roadmapOrder: 0 } },
      { where: { id: "b" }, data: { isMilestone: true, roadmapOrder: 1 } },
      { where: { id: "c" }, data: { isMilestone: true, roadmapOrder: 2 } },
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
    expect(db.task.update.mock.calls.map(([a]) => a)).toEqual([
      { where: { id: "y" }, data: { isMilestone: true, roadmapOrder: 5 } },
      { where: { id: "x" }, data: { isMilestone: true, roadmapOrder: 6 } },
    ]);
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
