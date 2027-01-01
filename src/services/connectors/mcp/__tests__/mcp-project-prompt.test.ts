import { NextRequest } from "next/server";

import { POST } from "@/app/api/mcp/route";
import {
  type BearerAuth,
  authenticateBearer,
} from "@/services/connectors/bearer";
import { createFakePrisma } from "@/services/ops/__tests__/fake-prisma";
import { getProjectAiPrompt } from "@/services/projects/ai-prompt";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { resolveWorkspaceAccess } from "@/lib/auth/workspace-auth";
import { enforceRateLimits } from "@/lib/security/rate-limit";

import { listMcpTools } from "../tools";

const mockState = { db: createFakePrisma() };

jest.mock("@/services/connectors/bearer", () => ({
  ...jest.requireActual("@/services/connectors/bearer"),
  authenticateBearer: jest.fn(),
}));
jest.mock("@/lib/auth/workspace-auth", () => ({
  ...jest.requireActual("@/lib/auth/workspace-auth"),
  resolveWorkspaceAccess: jest.fn(),
}));
jest.mock("@/lib/auth/email-verification-access", () => ({
  getEmailVerificationStatus: jest
    .fn()
    .mockResolvedValue({ required: false, verified: true }),
}));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEvent: jest.fn(),
  publishRealtimeEventSafe: jest.fn(),
}));
jest.mock("@/lib/security/rate-limit", () => ({
  enforceRateLimits: jest.fn().mockResolvedValue(null),
  ipRule: jest.fn(),
  accountRule: jest.fn(),
}));
jest.mock("@/lib/entitlements", () => ({
  ...jest.requireActual("@/lib/entitlements"),
  getPlan: jest.fn().mockResolvedValue("PRO"),
  canUseGoals: jest.fn(),
}));
jest.mock("@/lib/task-block-push", () => ({
  schedulePushTaskBlock: jest.fn(),
}));
jest.mock("@/services/scheduling/TaskSchedulingService", () => ({
  scheduleAllTasksForUser: jest.fn(),
  scheduleAllTasksForUserDetailed: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  get prisma() {
    return mockState.db.client;
  },
}));
jest.mock("@/services/projects/ai-prompt", () => ({
  getProjectAiPrompt: jest.fn(),
}));

const personal = {
  enabled: true,
  workspaceId: "personal-1",
  workspaceKind: WorkspaceKind.PERSONAL,
  role: WorkspaceRole.OWNER,
  dataScope: { mode: "workspace" as const, workspaceId: "personal-1" },
};

function rpc(args: Record<string, unknown>) {
  return new NextRequest("http://localhost/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer good-token",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "needt_project_prompt", arguments: args },
    }),
  });
}

async function call(args: Record<string, unknown>) {
  const body = await (await POST(rpc(args))).json();
  return {
    isError: body.result?.isError === true,
    payload: body.result ? JSON.parse(body.result.content[0].text) : body,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockState.db = createFakePrisma();
  jest.mocked(enforceRateLimits).mockResolvedValue(null);
  jest.mocked(resolveWorkspaceAccess).mockResolvedValue(personal);
  jest.mocked(authenticateBearer).mockResolvedValue({
    userId: "user-1",
    kind: "personal",
    scopes: ["needt.read"],
  } satisfies BearerAuth);
});

describe("needt_project_prompt", () => {
  it("is listed as a read-only tool", () => {
    const tool = listMcpTools().find((t) => t.name === "needt_project_prompt");
    expect(tool?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
    });
    expect(tool?.description).toMatch(/other connected tools/);
  });

  it("returns the project's prompt with a read-only token", async () => {
    jest.mocked(getProjectAiPrompt).mockResolvedValue({
      projectId: "p1",
      name: "Resale",
      prompt: "brief",
      connectors: [],
      links: { claude: "c", chatgpt: "g", promptInUrl: true },
      generatedAt: "2026-12-19T00:00:00.000Z",
    });
    const result = await call({ id: "p1" });
    expect(result.isError).toBe(false);
    expect(result.payload.prompt).toBe("brief");
    expect(getProjectAiPrompt).toHaveBeenCalledWith(
      "user-1",
      expect.objectContaining({ workspaceId: "personal-1" }),
      "p1"
    );
  });

  it("answers 404 for an unknown project", async () => {
    jest.mocked(getProjectAiPrompt).mockResolvedValue(null);
    const result = await call({ id: "missing" });
    expect(result.isError).toBe(true);
    expect(result.payload.status).toBe(404);
  });
});
