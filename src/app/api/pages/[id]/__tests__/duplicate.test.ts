import { NextRequest, NextResponse } from "next/server";

import { POST } from "@/app/api/pages/[id]/duplicate/route";
import { duplicatePage } from "@/services/pages/page-service";
import { PageAccessRole, WorkspaceRole } from "@prisma/client";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { resolvePageAccess } from "@/lib/auth/page-auth";

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/lib/auth/page-auth", () => ({ resolvePageAccess: jest.fn() }));
jest.mock("@/services/pages/page-service", () => ({
  duplicatePage: jest.fn(),
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

async function post(id = "page-1"): Promise<Response> {
  const response = await POST(
    new NextRequest(`http://localhost/api/pages/${id}/duplicate`, {
      method: "POST",
    }),
    { params: Promise.resolve({ id }) }
  );
  if (!response) throw new Error("Expected a route response.");
  return response;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(authenticateRequest)
    .mockResolvedValue({ userId: "user-1", workspace: undefined } as never);
  jest
    .mocked(resolvePageAccess)
    .mockResolvedValue({ pageId: "page-1", role: PageAccessRole.EDITOR });
});

describe("POST /api/pages/[id]/duplicate", () => {
  it("answers 201 with the copy the service made", async () => {
    jest.mocked(duplicatePage).mockResolvedValue({
      id: "copy-1",
      title: "Copy of Plan",
      blocks: [{ id: "b1" }],
    } as never);

    const response = await post();

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      page: { id: "copy-1", title: "Copy of Plan" },
    });
    expect(duplicatePage).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-1" }),
      "page-1"
    );
    expect(authenticateRequest).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      { requiredRole: WorkspaceRole.EDITOR }
    );
  });

  it("answers 404 for a page that does not exist", async () => {
    jest.mocked(duplicatePage).mockResolvedValue(null);
    const response = await post();
    expect(response.status).toBe(404);
  });

  it("refuses a viewer: the workspace role gate answers before any copy", async () => {
    jest.mocked(authenticateRequest).mockResolvedValue({
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    } as never);
    const response = await post();
    expect(response.status).toBe(403);
    expect(duplicatePage).not.toHaveBeenCalled();
  });

  it("refuses a page the caller cannot open", async () => {
    jest.mocked(resolvePageAccess).mockResolvedValue(null);
    const response = await post();
    expect(response.status).toBe(403);
    expect(duplicatePage).not.toHaveBeenCalled();
  });
});
