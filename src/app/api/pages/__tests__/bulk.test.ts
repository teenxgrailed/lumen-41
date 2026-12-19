import { NextRequest, NextResponse } from "next/server";

import { POST } from "@/app/api/pages/bulk/route";
import { restorePage, updatePage } from "@/services/pages/page-service";
import { WorkspaceRole } from "@prisma/client";

import { authenticateRequest } from "@/lib/auth/api-auth";

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/services/pages/page-service", () => ({
  updatePage: jest.fn(),
  restorePage: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    page: {
      findMany: jest.fn(async () => [
        { id: "child", parentId: "parent" },
        { id: "parent", parentId: null },
      ]),
    },
  },
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

async function post(body: unknown): Promise<Response> {
  const response = await POST(
    new NextRequest("http://localhost/api/pages/bulk", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );
  if (!response) throw new Error("Expected a route response.");
  return response;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(authenticateRequest)
    .mockResolvedValue({ userId: "user-1", workspace: undefined } as never);
  jest.mocked(updatePage).mockResolvedValue({ id: "x" } as never);
  jest.mocked(restorePage).mockResolvedValue({ id: "x" } as never);
});

describe("POST /api/pages/bulk", () => {
  it("requires the editor role", async () => {
    await post({ ids: ["a"], action: "pin" });
    expect(authenticateRequest).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      { requiredRole: WorkspaceRole.EDITOR }
    );
  });

  it("returns the auth response for a caller below editor", async () => {
    jest.mocked(authenticateRequest).mockResolvedValue({
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    } as never);
    const response = await post({ ids: ["a"], action: "pin" });
    expect(response.status).toBe(403);
    expect(updatePage).not.toHaveBeenCalled();
  });

  it.each([
    ["pin", { isFavorite: true }],
    ["unpin", { isFavorite: false }],
    ["trash", { trashed: true }],
  ] as const)(
    "%s updates every id with the same change",
    async (action, change) => {
      const response = await post({ ids: ["a", "b"], action });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        updated: ["a", "b"],
        failed: [],
      });
      expect(updatePage).toHaveBeenCalledTimes(2);
      expect(updatePage).toHaveBeenCalledWith(expect.anything(), "a", change);
      expect(updatePage).toHaveBeenCalledWith(expect.anything(), "b", change);
    }
  );

  it("restores a trashed tree parents first", async () => {
    await post({ ids: ["child", "parent"], action: "restore" });
    expect(jest.mocked(restorePage).mock.calls.map((c) => c[1])).toEqual([
      "parent",
      "child",
    ]);
  });

  it("restore goes through restorePage", async () => {
    const response = await post({ ids: ["a"], action: "restore" });
    expect(await response.json()).toEqual({ updated: ["a"], failed: [] });
    expect(restorePage).toHaveBeenCalledWith(expect.anything(), "a");
    expect(updatePage).not.toHaveBeenCalled();
  });

  it("move sets the project, and null removes it", async () => {
    await post({ ids: ["a"], action: "move", projectId: "project-1" });
    expect(updatePage).toHaveBeenLastCalledWith(expect.anything(), "a", {
      projectId: "project-1",
    });
    await post({ ids: ["a"], action: "move", projectId: null });
    expect(updatePage).toHaveBeenLastCalledWith(expect.anything(), "a", {
      projectId: null,
    });
  });

  it("reorder writes each page's own position", async () => {
    const response = await post({
      ids: ["a", "b"],
      action: "reorder",
      positions: { a: 2048, b: 1024 },
    });
    expect(response.status).toBe(200);
    expect(updatePage).toHaveBeenCalledWith(expect.anything(), "a", {
      position: 2048,
    });
    expect(updatePage).toHaveBeenCalledWith(expect.anything(), "b", {
      position: 1024,
    });
  });

  it("lists the pages that failed and still changes the others", async () => {
    jest
      .mocked(updatePage)
      .mockResolvedValueOnce({ id: "a" } as never)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("Project not found"));
    const response = await post({
      ids: ["a", "b", "c"],
      action: "move",
      projectId: "project-9",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      updated: ["a"],
      failed: [
        { id: "b", error: "Page not found or access denied" },
        { id: "c", error: "Project not found" },
      ],
    });
  });

  it.each([
    ["not JSON", "{nope"],
    ["no ids", { ids: [], action: "pin" }],
    [
      "more than 100 ids",
      {
        ids: Array.from({ length: 101 }, (_, i) => `p${i}`),
        action: "pin",
      },
    ],
    ["duplicate ids", { ids: ["a", "a"], action: "pin" }],
    ["unknown action", { ids: ["a"], action: "archive" }],
    ["move without projectId", { ids: ["a"], action: "move" }],
    ["reorder without positions", { ids: ["a"], action: "reorder" }],
    [
      "reorder missing one position",
      { ids: ["a", "b"], action: "reorder", positions: { a: 1 } },
    ],
  ] as const)("answers 400 for %s", async (_name, body) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(updatePage).not.toHaveBeenCalled();
    expect(restorePage).not.toHaveBeenCalled();
  });
});
