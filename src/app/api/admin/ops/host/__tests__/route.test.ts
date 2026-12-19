import { NextRequest, NextResponse } from "next/server";

import { authenticateBearer } from "@/services/connectors/bearer";
import { adminCallAllowed } from "@/services/connectors/mcp/admin-tools";

import { requireAdmin } from "@/lib/auth/api-auth";
import { getHostStatus } from "@/lib/ops/host-status";
import { enforceRateLimits } from "@/lib/security/rate-limit";

import { GET } from "../route";

jest.mock("@/lib/auth/api-auth", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/services/connectors/bearer", () => ({
  ...jest.requireActual("@/services/connectors/bearer"),
  authenticateBearer: jest.fn(),
}));
jest.mock("@/lib/ops/host-status", () => ({ getHostStatus: jest.fn() }));
jest.mock("@/lib/security/rate-limit", () => ({
  enforceRateLimits: jest.fn().mockResolvedValue(null),
  accountRule: jest.fn((_value, namespace, limit) => ({ namespace, limit })),
}));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
// The admin tools module pulls in the whole admin service layer.
jest.mock("@/services/connectors/mcp/admin-tools", () => ({
  adminCallAllowed: jest.fn(),
}));

const STATUS = {
  disk: { path: "/", totalGb: 200, freeGb: 80, usedPercent: 60 },
  appDisk: null,
  memory: { totalGb: 16, freeGb: 4, usedPercent: 75 },
  loadavg: [0.1, 0.2, 0.3],
  buildSha: "a".repeat(40),
  verdict: "ok",
  verdictFreeGb: 80,
  checkedAt: "2026-12-19T10:00:00.000Z",
};

const request = (headers: Record<string, string> = {}) =>
  new NextRequest("http://needt.test/api/admin/ops/host", { headers });

describe("GET /api/admin/ops/host", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getHostStatus as jest.Mock).mockResolvedValue(STATUS);
    (enforceRateLimits as jest.Mock).mockResolvedValue(null);
  });

  it("answers 401 to a caller with no session, and reads nothing", async () => {
    (requireAdmin as jest.Mock).mockResolvedValue(
      NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    );
    const response = await GET(request());
    expect(response.status).toBe(401);
    expect(getHostStatus).not.toHaveBeenCalled();
  });

  it("answers 403 to a signed-in non-admin, and reads nothing", async () => {
    (requireAdmin as jest.Mock).mockResolvedValue(
      NextResponse.json({ error: "Forbidden" }, { status: 403 })
    );
    const response = await GET(request());
    expect(response.status).toBe(403);
    expect(getHostStatus).not.toHaveBeenCalled();
  });

  it("returns the host status to an admin session", async () => {
    (requireAdmin as jest.Mock).mockResolvedValue(null);
    const response = await GET(request());
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toMatchObject({
      verdict: "ok",
      disk: { freeGb: 80, usedPercent: 60 },
      memory: { totalGb: 16 },
      buildSha: "a".repeat(40),
    });
    expect(Object.keys(body).sort()).toEqual(Object.keys(STATUS).sort());
    expect(authenticateBearer).not.toHaveBeenCalled();
  });

  it("answers 500 without leaking the error when the read fails", async () => {
    (requireAdmin as jest.Mock).mockResolvedValue(null);
    (getHostStatus as jest.Mock).mockRejectedValueOnce(
      new Error("statfs boom")
    );
    const response = await GET(request());
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("boom");
  });

  describe("with a bearer token", () => {
    const bearer = { authorization: "Bearer needt_x" };

    it("answers 401 to an unknown token", async () => {
      (authenticateBearer as jest.Mock).mockResolvedValue(null);
      const response = await GET(request(bearer));
      expect(response.status).toBe(401);
      expect(requireAdmin).not.toHaveBeenCalled();
      expect(getHostStatus).not.toHaveBeenCalled();
    });

    it("answers 403 insufficient_scope to a token without needt.admin.read (a personal token)", async () => {
      (authenticateBearer as jest.Mock).mockResolvedValue({
        userId: "u1",
        scopes: ["needt.read", "needt.write"],
        kind: "personal",
      });
      const response = await GET(request(bearer));
      expect(response.status).toBe(403);
      expect((await response.json()).error).toBe("insufficient_scope");
      expect(getHostStatus).not.toHaveBeenCalled();
    });

    it("answers 403 to a token with the scope whose owner is no longer an admin", async () => {
      (authenticateBearer as jest.Mock).mockResolvedValue({
        userId: "u1",
        scopes: ["needt.admin.read"],
        kind: "oauth",
      });
      (adminCallAllowed as jest.Mock).mockResolvedValue(false);
      const response = await GET(request(bearer));
      expect(response.status).toBe(403);
      expect(getHostStatus).not.toHaveBeenCalled();
    });

    it("returns the status to an admin's OAuth token with needt.admin.read", async () => {
      (authenticateBearer as jest.Mock).mockResolvedValue({
        userId: "u1",
        scopes: ["needt.read", "needt.admin.read"],
        kind: "oauth",
      });
      (adminCallAllowed as jest.Mock).mockResolvedValue(true);
      const response = await GET(request(bearer));
      expect(response.status).toBe(200);
      expect((await response.json()).verdict).toBe("ok");
    });

    it("passes on the rate-limit refusal", async () => {
      (authenticateBearer as jest.Mock).mockResolvedValue({
        userId: "u1",
        scopes: ["needt.admin.read"],
        kind: "oauth",
      });
      (adminCallAllowed as jest.Mock).mockResolvedValue(true);
      (enforceRateLimits as jest.Mock).mockResolvedValue(
        NextResponse.json({ error: "rate_limited" }, { status: 429 })
      );
      const response = await GET(request(bearer));
      expect(response.status).toBe(429);
      expect(getHostStatus).not.toHaveBeenCalled();
    });
  });
});
