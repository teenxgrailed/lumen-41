/**
 * The blocking routes' gate (flag, plan, person) and what the Settings editor
 * relies on: a bad site is refused, another person's profile is not found.
 */
import { NextRequest } from "next/server";

import { GET as access } from "../access/route";
import { DELETE, PATCH } from "../profiles/[id]/route";
import { GET, POST } from "../profiles/route";

const authenticate = jest.fn();
const flag = jest.fn();
const plan = jest.fn();
const db = {
  findMany: jest.fn(),
  findFirst: jest.fn(),
  count: jest.fn(),
  create: jest.fn(),
  updateMany: jest.fn(),
  deleteMany: jest.fn(),
};

jest.mock("@/lib/auth/api-auth", () => ({
  authenticateRequest: (...args: unknown[]) => authenticate(...args),
}));
jest.mock("@/services/connectors/auth", () => ({
  authenticateConnectorRequest: jest.fn(),
}));
jest.mock("@/lib/feature-flags", () => ({
  isFeatureEnabled: (...args: unknown[]) => flag(...args),
}));
jest.mock("@/lib/entitlements", () => ({
  getPlan: (...args: unknown[]) => plan(...args),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    blockingProfile: {
      findMany: (a: unknown) => db.findMany(a),
      findFirst: (a: unknown) => db.findFirst(a),
      count: (a: unknown) => db.count(a),
      create: (a: unknown) => db.create(a),
      updateMany: (a: unknown) => db.updateMany(a),
      deleteMany: (a: unknown) => db.deleteMany(a),
    },
  },
}));

const request = (method = "GET", body?: unknown) =>
  new NextRequest("http://localhost/api/blocking", {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const params = { params: Promise.resolve({ id: "p1" }) };

beforeEach(() => {
  jest.clearAllMocks();
  authenticate.mockResolvedValue({ userId: "u1" });
  flag.mockResolvedValue(true);
  plan.mockResolvedValue("PRO");
  db.findMany.mockResolvedValue([]);
  db.count.mockResolvedValue(0);
});

describe("GET /api/blocking/access", () => {
  it.each([
    [true, "PRO", "on"],
    [true, "FREE", "upgrade"],
    [false, "PRO", "off"],
  ])("flag %s, plan %s -> %s", async (enabled, kind, state) => {
    flag.mockResolvedValue(enabled);
    plan.mockResolvedValue(kind);
    const res = await access(request());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ state });
  });

  it("asks for a session", async () => {
    authenticate.mockResolvedValue({
      response: new Response(null, { status: 401 }),
    });
    expect((await access(request())).status).toBe(401);
    expect(flag).not.toHaveBeenCalled();
  });
});

describe("profiles", () => {
  it("is not found with the flag off and refused on Free", async () => {
    flag.mockResolvedValue(false);
    expect((await GET(request())).status).toBe(404);
    flag.mockResolvedValue(true);
    plan.mockResolvedValue("FREE");
    const res = await POST(request("POST", { name: "a" }));
    expect(res.status).toBe(403);
    expect(db.create).not.toHaveBeenCalled();
  });

  it("refuses a site that is not a domain", async () => {
    const res = await POST(
      request("POST", { name: "Deep work", sites: ["not a site"] })
    );
    expect(res.status).toBe(400);
    expect(db.create).not.toHaveBeenCalled();
  });

  it("stores the host of what was typed, for this person", async () => {
    db.create.mockResolvedValue({ id: "p1" });
    const res = await POST(
      request("POST", {
        name: "Deep work",
        sites: ["https://www.YouTube.com/feed"],
      })
    );
    expect(res.status).toBe(201);
    expect(db.create.mock.calls[0][0].data).toMatchObject({
      userId: "u1",
      sites: ["youtube.com"],
    });
  });

  it("does not find somebody else's profile", async () => {
    db.updateMany.mockResolvedValue({ count: 0 });
    db.deleteMany.mockResolvedValue({ count: 0 });
    expect(
      (await PATCH(request("PATCH", { enabled: false }), params)).status
    ).toBe(404);
    expect((await DELETE(request("DELETE"), params)).status).toBe(404);
    expect(db.updateMany.mock.calls[0][0].where).toEqual({
      id: "p1",
      userId: "u1",
    });
    expect(db.deleteMany.mock.calls[0][0].where).toEqual({
      id: "p1",
      userId: "u1",
    });
  });
});
