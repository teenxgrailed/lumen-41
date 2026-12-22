import { NextRequest } from "next/server";

import { POST } from "@/app/api/roadmap/stages/route";
import { RoadmapError } from "@/services/roadmap/service";

const makeStages = jest.fn();
const flag = { on: true };

jest.mock("@/lib/auth/api-auth", () => ({
  authenticateRequest: jest.fn(async () => ({
    userId: "u1",
    workspace: { workspaceId: "w1" },
  })),
}));
jest.mock("@/lib/feature-flags", () => ({
  projectRoadmapEnabled: async () => flag.on,
}));
jest.mock("@/services/roadmap/service", () => ({
  ...jest.requireActual("@/services/roadmap/service"),
  makeStages: (...args: unknown[]) => makeStages(...args),
}));
jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

const post = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/roadmap/stages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );

beforeEach(() => {
  jest.clearAllMocks();
  flag.on = true;
});

describe("POST /api/roadmap/stages", () => {
  it("makes the board's tasks stages when no taskIds are sent", async () => {
    makeStages.mockResolvedValue({ marked: 3, from: "board", roadmap: {} });
    const res = await post({ projectId: "p1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ marked: 3, from: "board" });
    expect(makeStages).toHaveBeenCalledWith(
      "u1",
      { workspaceId: "w1" },
      {
        projectId: "p1",
      }
    );
  });

  it("passes picked tasks in order", async () => {
    makeStages.mockResolvedValue({ marked: 2, from: "picked", roadmap: {} });
    await post({ projectId: "p1", taskIds: ["b", "a"] });
    expect(makeStages.mock.calls[0][2]).toEqual({
      projectId: "p1",
      taskIds: ["b", "a"],
    });
  });

  it("passes groups: each becomes a stage with its tasks as steps", async () => {
    makeStages.mockResolvedValue({
      marked: 0,
      created: 2,
      linked: 3,
      from: "groups",
      roadmap: {},
    });
    const groups = [
      { title: "This week", taskIds: ["a", "b"] },
      { title: " Next week ", taskIds: ["c"] },
    ];
    const res = await post({ projectId: "p1", groups });
    expect(res.status).toBe(200);
    expect(makeStages.mock.calls[0][2]).toEqual({
      projectId: "p1",
      groups: [groups[0], { title: "Next week", taskIds: ["c"] }],
    });
  });

  it("caps top-level taskIds at 200 (each is a stage) but lets a group hold 5000", async () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`);
    makeStages.mockResolvedValue({ marked: 0, from: "picked", roadmap: {} });
    expect((await post({ projectId: "p1", taskIds: ids(200) })).status).toBe(
      200
    );
    expect((await post({ projectId: "p1", taskIds: ids(201) })).status).toBe(
      400
    );
    const groups = [{ title: "Overdue", taskIds: ids(5000) }];
    expect((await post({ projectId: "p1", groups })).status).toBe(200);
    const tooMany = [{ title: "Overdue", taskIds: ids(5001) }];
    expect((await post({ projectId: "p1", groups: tooMany })).status).toBe(400);
  });

  it("is 404 while the flag is off, and writes nothing", async () => {
    flag.on = false;
    const res = await post({ projectId: "p1" });
    expect(res.status).toBe(404);
    expect(makeStages).not.toHaveBeenCalled();
  });

  it.each([
    [{}],
    [{ projectId: "" }],
    [{ projectId: "p1", taskIds: [] }],
    [{ projectId: "p1", taskIds: [1] }],
    [{ projectId: "p1", extra: true }],
    [{ projectId: "p1", groups: [] }],
    [{ projectId: "p1", groups: [{ title: "", taskIds: ["a"] }] }],
    [{ projectId: "p1", groups: [{ title: "A", taskIds: ["a"], extra: 1 }] }],
    [
      {
        projectId: "p1",
        taskIds: ["a"],
        groups: [{ title: "A", taskIds: ["a"] }],
      },
    ],
    ["not json"],
  ])("refuses %j with 400", async (body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(makeStages).not.toHaveBeenCalled();
  });

  it("maps a RoadmapError to its status and code", async () => {
    makeStages.mockRejectedValue(
      new RoadmapError(400, "no_board", "This project has no plan board")
    );
    const res = await post({ projectId: "p1" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "no_board" });
  });

  it("an unexpected failure is a 500 without details", async () => {
    makeStages.mockRejectedValue(new Error("boom"));
    const res = await post({ projectId: "p1" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal_error" });
  });
});
