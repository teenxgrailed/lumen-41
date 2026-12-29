import type { NextRequest } from "next/server";

import { RoadmapError } from "@/services/roadmap/service";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { MCP_TOOLS, type McpToolContext, listMcpTools } from "../tools";

const mockState = {
  enabled: true,
  workspace: {
    enabled: true,
    workspaceId: "ws-1",
    workspaceKind: WorkspaceKind.PERSONAL,
    role: WorkspaceRole.OWNER,
    dataScope: { mode: "workspace" as const, workspaceId: "ws-1" },
  },
};
const getRoadmap = jest.fn();
const setRoadmap = jest.fn();

jest.mock("@/lib/feature-flags", () => ({
  agentHubEnabled: async () => false,
  dayFocusEnabled: async () => true,
  dayPlanEnabled: async () => true,
  isFeatureEnabled: async () => false,
  projectRoadmapEnabled: async () => mockState.enabled,
}));
jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/services/connectors/auth", () => ({
  ...jest.requireActual("@/services/connectors/auth"),
  authorizeConnectorWorkspace: async () => ({
    workspace: mockState.workspace,
  }),
}));
jest.mock("@/services/roadmap/service", () => ({
  ...jest.requireActual("@/services/roadmap/service"),
  getRoadmap: (...args: unknown[]) => getRoadmap(...args),
  setRoadmap: (...args: unknown[]) => setRoadmap(...args),
}));

const tool = (name: string) => {
  const found = MCP_TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
};

const ctx = {
  request: {} as NextRequest,
  userId: "user-1",
  auth: {
    userId: "user-1",
    kind: "personal",
    scopes: ["needt.read", "needt.write"],
  },
} as unknown as McpToolContext;

const parse = (r: { content: { text: string }[]; isError?: boolean }) => ({
  isError: r.isError === true,
  body: JSON.parse(r.content[0].text),
});

beforeEach(() => {
  jest.clearAllMocks();
  mockState.enabled = true;
});

describe("Roadmap MCP tools", () => {
  it("are listed, with the read tool read-only and the setter not", () => {
    const names = listMcpTools(["needt.read", "needt.write"]).map(
      (t) => t.name
    );
    expect(names).toEqual(
      expect.arrayContaining(["needt_roadmap_get", "needt_roadmap_set"])
    );
    expect(tool("needt_roadmap_get").annotations.readOnlyHint).toBe(true);
    expect(tool("needt_roadmap_set").annotations.readOnlyHint).toBe(false);
  });

  it("needt_update_task takes milestone and roadmapOrder", () => {
    const update = listMcpTools().find((t) => t.name === "needt_update_task");
    const schema = JSON.stringify(update?.inputSchema);
    expect(schema).toContain("milestone");
    expect(schema).toContain("roadmapOrder");
  });

  it("needt_create_task takes milestone and roadmapOrder, and says so in its schema", () => {
    const create = listMcpTools().find((t) => t.name === "needt_create_task");
    const props = (
      create?.inputSchema as { properties: Record<string, unknown> }
    ).properties;
    expect(props).toHaveProperty("milestone");
    expect(props).toHaveProperty("roadmapOrder");
    const input = tool("needt_create_task").input;
    expect(
      input.safeParse({
        title: "T",
        projectId: "p",
        milestone: true,
        roadmapOrder: 0,
      }).success
    ).toBe(true);
    expect(input.safeParse({ title: "T", roadmapOrder: -1 }).success).toBe(
      false
    );
    expect(input.safeParse({ title: "T", milestone: "yes" }).success).toBe(
      false
    );
  });

  it("needt_update_task lists milestone and roadmapOrder as properties and in its description", () => {
    const update = listMcpTools().find((t) => t.name === "needt_update_task");
    const props = (
      update?.inputSchema as { properties: Record<string, unknown> }
    ).properties;
    expect(Object.keys(props)).toEqual(
      expect.arrayContaining(["milestone", "roadmapOrder"])
    );
    expect(update?.description).toContain("milestone");
    expect(update?.description).toContain("roadmapOrder");
  });

  it("needt_create_task and needt_update_task take roadmapStageId, and the roadmap read says what the link is", () => {
    const create = tool("needt_create_task").input;
    expect(
      create.safeParse({ title: "T", projectId: "p", roadmapStageId: "s1" })
        .success
    ).toBe(true);
    expect(
      create.safeParse({ title: "T", projectId: "p", roadmapStageId: "" })
        .success
    ).toBe(false);
    const update = tool("needt_update_task");
    expect(
      update.input.safeParse({ id: "t", roadmapStageId: "s1" }).success
    ).toBe(true);
    expect(
      update.input.safeParse({ id: "t", roadmapStageId: null }).success
    ).toBe(true);
    expect(update.description).toContain("roadmapStageId");
    expect(tool("needt_roadmap_get").description).toContain("roadmapStageId");
  });

  it("needt_roadmap_get says it answers whereWeAre, planPageId and lanes", () => {
    const text = tool("needt_roadmap_get").description;
    expect(text).toContain("whereWeAre");
    expect(text).toContain("planPageId");
    expect(text).toContain("lanes");
  });

  it("needt_roadmap_get passes whereWeAre and planPageId through", async () => {
    getRoadmap.mockResolvedValue({
      source: "project",
      stages: [],
      lanes: [],
      currentId: null,
      whereWeAre: "wire the billing webhook",
      planPageId: "pg_1",
    });
    const out = parse(
      await tool("needt_roadmap_get").invoke(ctx, {
        source: "project",
        projectId: "p1",
      })
    );
    expect(out.body).toMatchObject({
      whereWeAre: "wire the billing webhook",
      planPageId: "pg_1",
    });
  });

  it("needt_roadmap_get reads the roadmap of a source", async () => {
    getRoadmap.mockResolvedValue({
      source: "goals",
      stages: [],
      currentId: null,
    });
    const out = parse(
      await tool("needt_roadmap_get").invoke(ctx, { source: "goals" })
    );
    expect(out.isError).toBe(false);
    expect(out.body.source).toBe("goals");
    expect(getRoadmap).toHaveBeenCalledWith("user-1", mockState.workspace, {
      source: "goals",
    });
  });

  it("answers roadmap_off while the flag is off, reading and writing nothing", async () => {
    mockState.enabled = false;
    const read = parse(
      await tool("needt_roadmap_get").invoke(ctx, { source: "projects" })
    );
    const write = parse(
      await tool("needt_roadmap_set").invoke(ctx, {
        source: "projects",
        pin: "x",
      })
    );
    expect(read).toMatchObject({
      isError: true,
      body: { error: "roadmap_off" },
    });
    expect(write).toMatchObject({
      isError: true,
      body: { error: "roadmap_off" },
    });
    expect(getRoadmap).not.toHaveBeenCalled();
    expect(setRoadmap).not.toHaveBeenCalled();
  });

  it("needt_roadmap_set pins, styles and reorders in one call", async () => {
    setRoadmap.mockResolvedValue({ currentId: "b", stages: [] });
    const out = parse(
      await tool("needt_roadmap_set").invoke(ctx, {
        source: "project",
        projectId: "p1",
        pin: "b",
        styles: { a: 3, c: null },
        order: ["b", "a", "c"],
      })
    );
    expect(out.isError).toBe(false);
    expect(setRoadmap).toHaveBeenCalledWith("user-1", mockState.workspace, {
      source: "project",
      projectId: "p1",
      pin: "b",
      styles: { a: 3, c: null },
      order: ["b", "a", "c"],
    });
  });

  it("needt_roadmap_set refuses an empty change", async () => {
    const out = parse(
      await tool("needt_roadmap_set").invoke(ctx, { source: "goals" })
    );
    expect(out).toMatchObject({
      isError: true,
      body: { error: "invalid_input" },
    });
    expect(setRoadmap).not.toHaveBeenCalled();
  });

  it("turns a RoadmapError into a tool error", async () => {
    setRoadmap.mockRejectedValue(
      new RoadmapError(400, "unknown_stage", "Not a stage: zzz")
    );
    const out = parse(
      await tool("needt_roadmap_set").invoke(ctx, {
        source: "goals",
        pin: "zzz",
      })
    );
    expect(out).toMatchObject({
      isError: true,
      body: { status: 400, error: "unknown_stage" },
    });
  });

  it("rejects a bad style number at the schema", () => {
    const schema = tool("needt_roadmap_set").input;
    expect(
      schema.safeParse({ source: "goals", styles: { a: 9 } }).success
    ).toBe(false);
    expect(
      schema.safeParse({ source: "goals", styles: { a: 6, b: null } }).success
    ).toBe(true);
    expect(schema.safeParse({ source: "nope", pin: "a" }).success).toBe(false);
  });
});
