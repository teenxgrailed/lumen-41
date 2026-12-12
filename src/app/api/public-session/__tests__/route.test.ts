import { NextRequest } from "next/server";

import { getToken } from "next-auth/jwt";

import { GET } from "@/app/api/public-session/route";

import { prisma } from "@/lib/prisma";

import { middleware } from "@/middleware";

jest.mock("next-auth/jwt", () => ({ getToken: jest.fn() }));
jest.mock("@/lib/auth/auth-secret", () => ({ authSecret: () => "secret" }));
jest.mock("@/lib/logger", () => ({
  logger: {
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  },
}));
jest.mock("@/lib/prisma", () => ({
  prisma: { user: { findUnique: jest.fn() } },
}));

const tokenOf = jest.mocked(getToken);
const findUser = jest.mocked(prisma.user.findUnique);

const URL = "https://use.needt.app/api/public-session";
const LANDING = "https://needt.app";

function get(origin?: string) {
  return new NextRequest(URL, { headers: origin ? { Origin: origin } : {} });
}

function signedInAs(user: Record<string, unknown>) {
  tokenOf.mockResolvedValue({ sub: "user_1", sessionVersion: 2 });
  findUser.mockResolvedValue({
    email: "max@example.com",
    image: null,
    isActive: true,
    name: "Max Example",
    sessionVersion: 2,
    ...user,
  } as never);
}

beforeEach(() => {
  jest.resetAllMocks();
});

describe("GET /api/public-session", () => {
  it("says signed out without a session and reads no user", async () => {
    tokenOf.mockResolvedValue(null);
    const response = await GET(get(LANDING));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ signedIn: false });
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(LANDING);
    expect(response.headers.get("Access-Control-Allow-Credentials")).toBe(
      "true"
    );
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Vary")).toBe("Origin");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(findUser).not.toHaveBeenCalled();
  });

  it("gives a signed-in person only the initial and the avatar", async () => {
    signedInAs({ image: "https://lh3.googleusercontent.com/a/x" });
    const response = await GET(get("https://www.needt.app"));

    await expect(response.json()).resolves.toEqual({
      signedIn: true,
      initial: "M",
      image: "https://lh3.googleusercontent.com/a/x",
    });
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://www.needt.app"
    );
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("takes the initial from the email when there is no name", async () => {
    signedInAs({ name: null, email: "zoe@example.com" });
    const response = await GET(get(LANDING));
    await expect(response.json()).resolves.toEqual({
      signedIn: true,
      initial: "Z",
      image: null,
    });
  });

  it("drops an image that is not https or a data: image", async () => {
    signedInAs({ image: "http://tracker.example/pixel.png" });
    const response = await GET(get(LANDING));
    await expect(response.json()).resolves.toMatchObject({ image: null });
  });

  it.each([
    ["a revoked session", { sessionVersion: 3 }],
    ["a deactivated account", { isActive: false }],
  ])("treats %s as signed out", async (_name, user) => {
    signedInAs(user);
    const response = await GET(get(LANDING));
    await expect(response.json()).resolves.toEqual({ signedIn: false });
  });

  it.each([
    "https://evil.example",
    "https://needt.app.evil.example",
    "http://needt.app",
    "null",
  ])("refuses the origin %s without reading the session", async (origin) => {
    signedInAs({});
    const response = await GET(get(origin));

    expect(response.status).toBe(403);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(response.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(tokenOf).not.toHaveBeenCalled();
    expect(findUser).not.toHaveBeenCalled();
  });

  it("answers 500 without caching when the database fails", async () => {
    signedInAs({});
    findUser.mockRejectedValue(new Error("db down"));
    const response = await GET(get(LANDING));
    expect(response.status).toBe(500);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("is not redirected to sign-in by the middleware", async () => {
    tokenOf.mockResolvedValue(null);
    const response = await middleware(get(LANDING));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });
});
