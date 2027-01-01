import { NextRequest } from "next/server";

import { GET as scheduleGet } from "@/app/api/connect/schedule/route";

import { handleMcpMessage } from "../server";
import type { McpToolContext } from "../tools";

const mockFlags = { focus_blocking: false };

jest.mock("@/lib/feature-flags", () => ({
  agentHubEnabled: async () => false,
  dayFocusEnabled: async () => true,
  dayPlanEnabled: async () => true,
  isFeatureEnabled: async (key: string) =>
    key === "focus_blocking" && mockFlags.focus_blocking,
}));
jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/app/api/connect/schedule/route", () => ({
  GET: jest.fn(),
  POST: jest.fn(),
}));

const ctx = {
  request: new NextRequest("https://mcp.needt.app/mcp", { method: "POST" }),
  userId: "u1",
  auth: { kind: "oauth", scopes: ["needt.read", "needt.write"] },
} as unknown as McpToolContext;

const ask = async (method: string, params?: unknown) =>
  (await handleMcpMessage(ctx, { jsonrpc: "2.0", id: 1, method, params }))!;
const call = (name: string, args: unknown = {}) =>
  ask("tools/call", { name, arguments: args });
const content = (answer: { result?: unknown }) => {
  const result = answer.result as {
    isError?: boolean;
    content: { text: string }[];
  };
  return { ...result, payload: JSON.parse(result.content[0].text) };
};

describe("focus blocking tools", () => {
  const names = async () =>
    (
      (await ask("tools/list")).result as { tools: { name: string }[] }
    ).tools.map((tool) => tool.name);

  it("do not exist while the flag is off, and do while it is on", async () => {
    mockFlags.focus_blocking = false;
    expect(await names()).not.toContain("needt_blocking");
    expect(await names()).not.toContain("needt_blocking_profile");
    expect((await call("needt_blocking")).error?.code).toBe(-32601);

    mockFlags.focus_blocking = true;
    expect(await names()).toEqual(
      expect.arrayContaining(["needt_blocking", "needt_blocking_profile"])
    );
  });
});

describe("needt_schedule", () => {
  it("answers with compact rows", async () => {
    jest.mocked(scheduleGet).mockResolvedValue(
      Response.json({
        generatedAt: "2027-01-01T00:00:00.000Z",
        tasks: [
          {
            id: "t1",
            title: "Write",
            scheduledStart: null,
            description: null,
            syncHash: "abc",
            scheduledBlocks: [{ id: "b1", start: "2027-01-01T09:00:00.000Z" }],
          },
        ],
      }) as never
    );
    const { payload } = content(await call("needt_schedule", { run: false }));
    expect(payload).toEqual({
      generatedAt: "2027-01-01T00:00:00.000Z",
      tasks: [
        {
          id: "t1",
          title: "Write",
          scheduledStart: null,
          scheduledBlocks: [{ id: "b1", start: "2027-01-01T09:00:00.000Z" }],
        },
      ],
    });
  });

  it("says what to do when the call stops on an error, and keeps the cause to the log", async () => {
    jest.mocked(scheduleGet).mockRejectedValue(new Error("secret detail"));
    const read = content(await call("needt_schedule", { run: false }));
    expect(read.isError).toBe(true);
    expect(read.payload).toMatchObject({ status: 500, error: "TOOL_FAILED" });
    expect(read.payload.message).toContain("nothing was changed");
    expect(JSON.stringify(read.payload)).not.toContain("secret detail");
  });
});
