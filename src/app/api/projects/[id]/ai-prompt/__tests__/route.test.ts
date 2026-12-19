import { NextRequest, NextResponse } from "next/server";

import { GET } from "@/app/api/projects/[id]/ai-prompt/route";
import { authenticateConnectorRequest } from "@/services/connectors/auth";
import { getProjectAiPrompt } from "@/services/projects/ai-prompt";

import { authenticateRequest } from "@/lib/auth/api-auth";

jest.mock("@/lib/auth/api-auth");
jest.mock("@/services/connectors/auth", () => ({
  authenticateConnectorRequest: jest.fn(),
}));
jest.mock("@/services/projects/ai-prompt", () => ({
  getProjectAiPrompt: jest.fn(),
}));

const workspace = {
  enabled: true,
  workspaceId: "ws-1",
  workspaceKind: "PERSONAL" as const,
  role: "OWNER" as const,
  dataScope: { mode: "workspace" as const, workspaceId: "ws-1" },
};
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const answer = {
  projectId: "p1",
  name: "Resale",
  prompt: "brief",
  connectors: [],
  links: { claude: "c", chatgpt: "g", promptInUrl: true },
  generatedAt: "2026-12-19T00:00:00.000Z",
};

describe("GET /api/projects/[id]/ai-prompt", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getProjectAiPrompt).mockResolvedValue(answer);
  });

  it("serves the app session", async () => {
    jest
      .mocked(authenticateRequest)
      .mockResolvedValue({ userId: "u1", workspace });
    const response = await GET(
      new NextRequest("http://localhost/api/projects/p1/ai-prompt"),
      params("p1")
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
    expect(getProjectAiPrompt).toHaveBeenCalledWith("u1", workspace, "p1");
    expect(authenticateConnectorRequest).not.toHaveBeenCalled();
  });

  it("serves a bearer token from outside", async () => {
    jest.mocked(authenticateConnectorRequest).mockResolvedValue({
      userId: "u2",
      workspace,
      bearer: {} as never,
    });
    const response = await GET(
      new NextRequest("http://localhost/api/projects/p1/ai-prompt", {
        headers: { authorization: "Bearer ndt_x" },
      }),
      params("p1")
    );
    expect(response.status).toBe(200);
    expect(getProjectAiPrompt).toHaveBeenCalledWith("u2", workspace, "p1");
    expect(authenticateRequest).not.toHaveBeenCalled();
  });

  it("passes auth failures through and 404s an unknown project", async () => {
    jest.mocked(authenticateRequest).mockResolvedValue({
      response: new NextResponse("Unauthorized", { status: 401 }),
    });
    const denied = await GET(
      new NextRequest("http://localhost/api/projects/p1/ai-prompt"),
      params("p1")
    );
    expect(denied.status).toBe(401);

    jest
      .mocked(authenticateRequest)
      .mockResolvedValue({ userId: "u1", workspace });
    jest.mocked(getProjectAiPrompt).mockResolvedValue(null);
    const missing = await GET(
      new NextRequest("http://localhost/api/projects/x/ai-prompt"),
      params("x")
    );
    expect(missing.status).toBe(404);
  });
});
