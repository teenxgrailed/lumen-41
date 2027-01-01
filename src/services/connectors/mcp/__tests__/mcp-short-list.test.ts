import { NextRequest } from "next/server";

import { POST as controlPost } from "@/app/api/connect/control/route";
import { DELETE as reminderDelete } from "@/app/api/connect/reminders/[id]/route";
import { POST as remindersPost } from "@/app/api/connect/reminders/route";
import {
  GET as scheduleGet,
  POST as schedulePost,
} from "@/app/api/connect/schedule/route";
import { GET, POST } from "@/app/api/mcp/claude/route";
import { authorizeConnectorWorkspace } from "@/services/connectors/auth";
import {
  type BearerAuth,
  authenticateBearer,
} from "@/services/connectors/bearer";

import { isMcpResource } from "@/lib/mcp-config";
import { prisma } from "@/lib/prisma";
import { enforceRateLimits } from "@/lib/security/rate-limit";

import { SHORT_SURFACE, SHORT_TOOLS } from "../short-list";
import { MCP_TOOLS, isWriteCall, requiredScopes } from "../tools";

jest.mock("@/lib/prisma", () => ({
  prisma: { habit: { findMany: jest.fn(), findFirst: jest.fn() } },
}));
jest.mock("@/services/connectors/auth", () => ({
  ...jest.requireActual("@/services/connectors/auth"),
  authorizeConnectorWorkspace: jest.fn(),
}));
jest.mock("@/lib/feature-flags", () => ({
  agentHubEnabled: async () => true,
  dayFocusEnabled: async () => true,
  dayPlanEnabled: async () => true,
  isFeatureEnabled: async () => true,
}));
jest.mock("@/services/agent-hub/register", () => ({}));
// The real one opens a Redis connection and keeps the test run alive.
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEventSafe: jest.fn(),
}));
jest.mock("@/services/connectors/bearer", () => ({
  ...jest.requireActual("@/services/connectors/bearer"),
  authenticateBearer: jest.fn(),
}));
jest.mock("@/lib/security/rate-limit", () => ({
  accountRule: jest.fn((_id: string, name: string) => name),
  ipRule: jest.fn((_req: unknown, name: string) => name),
  enforceRateLimits: jest.fn().mockResolvedValue(null),
}));
jest.mock("@/app/api/connect/schedule/route", () => ({
  GET: jest.fn(),
  POST: jest.fn(),
}));
jest.mock("@/app/api/connect/control/route", () => ({ POST: jest.fn() }));
jest.mock("@/app/api/connect/reminders/route", () => ({
  GET: jest.fn(),
  POST: jest.fn(),
}));
jest.mock("@/app/api/connect/reminders/[id]/route", () => ({
  DELETE: jest.fn(),
  PATCH: jest.fn(),
}));

const ADDRESS = "https://mcp.needt.app/claude";

function signedIn(scopes: BearerAuth["scopes"]) {
  jest
    .mocked(authenticateBearer)
    .mockResolvedValue({ userId: "u1", kind: "oauth", scopes });
}

async function ask(method: string, params?: unknown) {
  const response = await POST(
    new NextRequest("https://mcp.needt.app/api/mcp/claude", {
      method: "POST",
      headers: { authorization: "Bearer ndt_oat_x" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    })
  );
  return { response, body: await response.json() };
}
const call = (name: string, args: unknown = {}) =>
  ask("tools/call", { name, arguments: args });

/** The body the tool sent to a route it runs. */
async function sent(route: unknown) {
  const request = (route as jest.Mock).mock.calls[0][0] as NextRequest;
  return request.json();
}

beforeEach(() => {
  jest.clearAllMocks();
  signedIn(["needt.read", "needt.write"]);
  for (const route of [
    scheduleGet,
    schedulePost,
    controlPost,
    remindersPost,
    reminderDelete,
  ]) {
    (route as unknown as jest.Mock).mockImplementation(async () =>
      Response.json({ ok: true })
    );
  }
});

describe("the short list of tools", () => {
  const list = SHORT_SURFACE.list();
  const names = list.map((tool) => tool.name);

  it("is short, has no name twice and no admin, hub or memory tool", () => {
    expect(names.length).toBeLessThanOrEqual(40);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      expect(name).not.toMatch(/admin|agent|memor|remember|control|bulk/);
      expect(name.length).toBeLessThanOrEqual(64);
    }
  });

  it("names only its own tools anywhere in its texts", () => {
    const own = new Set(names);
    const texts = JSON.stringify(list) + SHORT_SURFACE.instructions;
    const others = (texts.match(/needt_[a-z_]+/g) ?? []).filter(
      (name) => !own.has(name)
    );
    expect(others).toEqual([]);
    for (const tool of list) expect(tool.description).toBeTruthy();
  });

  it("keeps reading and writing apart, whatever the arguments", () => {
    for (const tool of SHORT_TOOLS) {
      expect(tool.annotations.title).toBeTruthy();
      expect(isWriteCall(tool, {})).toBe(!tool.annotations.readOnlyHint);
      if (tool.annotations.readOnlyHint) {
        expect(tool.annotations.destructiveHint).toBe(false);
      }
      if (
        /update|complete|delete|remove|undo|reschedule|run_/.test(tool.name)
      ) {
        expect(tool.annotations.destructiveHint).toBe(true);
      }
    }
    expect(
      requiredScopes(SHORT_SURFACE.find("needt_list")!, { type: "mail" })
    ).toContain("mail.read");
  });

  it("leaves the full list as it was", () => {
    const full = new Map(MCP_TOOLS.map((tool) => [tool.name, tool]));
    expect(full.get("needt_update_task")?.annotations.destructiveHint).toBe(
      false
    );
    expect(full.has("needt_get_schedule")).toBe(false);
  });
});

describe("the address", () => {
  it("is a resource a token can be asked for", () => {
    expect(SHORT_SURFACE.resource()).toBe(ADDRESS);
    expect(isMcpResource(ADDRESS)).toBe(true);
    expect(isMcpResource(`${ADDRESS}/`)).toBe(false);
  });

  it("challenges for its own resource, without and with too narrow a token", async () => {
    const own = `resource_metadata="https://mcp.needt.app/.well-known/oauth-protected-resource/claude"`;
    jest.mocked(authenticateBearer).mockResolvedValue(null);
    const without = await ask("tools/list");
    expect(without.response.status).toBe(401);
    expect(without.response.headers.get("www-authenticate")).toContain(own);

    signedIn(["needt.read"]);
    const narrow = await call("needt_run_schedule");
    expect(narrow.response.status).toBe(403);
    expect(narrow.response.headers.get("www-authenticate")).toContain(own);
    expect(schedulePost).not.toHaveBeenCalled();
    expect((await GET()).status).toBe(405);
  });

  it("lists its tools and knows no others", async () => {
    const { body } = await ask("tools/list");
    expect(body.result.tools).toHaveLength(SHORT_TOOLS.length);
    const init = await ask("initialize", { protocolVersion: "2025-11-25" });
    expect(init.body.result.instructions).toBe(SHORT_SURFACE.instructions);
    for (const name of ["needt_control", "needt_bulk", "needt_admin_users"]) {
      expect((await call(name)).body.error.message).toBe(
        `Unknown tool: ${name}`
      );
    }
  });
});

describe("tools made from one action of a larger one", () => {
  it("reads the schedule without running it, and runs it apart from that", async () => {
    signedIn(["needt.read"]);
    await call("needt_get_schedule");
    expect(scheduleGet).toHaveBeenCalledTimes(1);
    expect(schedulePost).not.toHaveBeenCalled();
    expect(enforceRateLimits).not.toHaveBeenCalledWith(
      ["mcp:write"],
      expect.anything()
    );

    signedIn(["needt.read", "needt.write"]);
    await call("needt_run_schedule");
    expect(schedulePost).toHaveBeenCalledTimes(1);
    expect(enforceRateLimits).toHaveBeenCalledWith(
      ["mcp:write"],
      expect.anything()
    );
  });

  it("does only its own action", async () => {
    await call("needt_update_event", { id: "e1", title: "Dentist" });
    expect(await sent(controlPost)).toEqual({
      action: "update_event",
      id: "e1",
      title: "Dentist",
    });
    await call("needt_set_reminder", { taskId: "t1", offsetMinutes: 10 });
    expect(await sent(remindersPost)).toEqual({
      taskId: "t1",
      offsetMinutes: 10,
    });
    await call("needt_delete_reminder", { id: "r1" });
    expect(reminderDelete).toHaveBeenCalledTimes(1);

    const other = await call("needt_update_event", {
      id: "e1",
      action: "delete_event",
    });
    expect(other.body.result.isError).toBe(true);
    expect(controlPost).toHaveBeenCalledTimes(1);
  });
});

describe("habits a person is quitting", () => {
  it("are left out of lists, reads and search", async () => {
    jest.mocked(authorizeConnectorWorkspace).mockResolvedValue({
      userId: "u1",
      workspace: {
        workspaceId: "w1",
        workspaceKind: "PERSONAL",
        role: "OWNER",
        dataScope: { mode: "workspace", workspaceId: "w1" },
      },
    } as never);
    jest.mocked(prisma.habit.findMany).mockResolvedValue([]);
    jest.mocked(prisma.habit.findFirst).mockResolvedValue(null);

    await call("needt_list", { type: "habit" });
    await call("needt_search", { query: "smoking", types: ["habit"] });
    const read = await call("needt_get", { type: "habit", id: "h1" });
    expect(read.body.result.isError).toBe(true);

    const asked = [
      ...jest.mocked(prisma.habit.findMany).mock.calls,
      ...jest.mocked(prisma.habit.findFirst).mock.calls,
    ];
    expect(asked).toHaveLength(3);
    for (const [query] of asked) expect(query?.where?.kind).toBe("BUILD");
  });
});
