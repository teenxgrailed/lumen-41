import { getToken } from "next-auth/jwt";
import { NextRequest } from "next/server";

import {
  ADD_EMAIL_RECENT_AUTH_MINUTES,
  authenticateAddEmailRequest,
} from "@/lib/auth/add-email-request-auth";
import { getEmailVerificationStatus } from "@/lib/auth/email-verification-access";
import { prisma } from "@/lib/prisma";

jest.mock("next-auth/jwt", () => ({ getToken: jest.fn() }));
jest.mock("@/lib/auth/auth-secret", () => ({ authSecret: () => "secret" }));
jest.mock("@/lib/auth/email-verification-access", () => ({
  getEmailVerificationStatus: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: { user: { findUnique: jest.fn() } },
}));

const findUnique = prisma.user.findUnique as unknown as jest.Mock;
const NOW = new Date("2026-12-22T12:00:00.000Z");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const req = () =>
  new NextRequest("http://localhost/api/auth/email-verification/add-email", {
    method: "POST",
  });

function account(over: Record<string, unknown> = {}) {
  return {
    id: "x-user",
    email: null,
    isActive: true,
    sessionVersion: 0,
    lastAuthenticatedAt: minutesAgo(1),
    ...over,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(getToken)
    .mockImplementation((async ({ raw }: { raw?: boolean }) =>
      raw ? "raw-jwt" : { sub: "x-user", sessionVersion: 0 }) as never);
  findUnique.mockResolvedValue(account());
  jest
    .mocked(getEmailVerificationStatus)
    .mockResolvedValue({ email: null, verified: false, required: true });
});

describe("authenticateAddEmailRequest", () => {
  it("lets a person who has just signed in with X through, with no extra step", async () => {
    const auth = await authenticateAddEmailRequest(req(), { now: NOW });
    expect(auth).toEqual({ userId: "x-user" });
  });

  it("refuses a request with no session", async () => {
    jest.mocked(getToken).mockResolvedValue(null);
    const auth = await authenticateAddEmailRequest(req(), { now: NOW });
    expect(auth.response?.status).toBe(401);
  });

  it("refuses a session revoked by 'sign out everywhere'", async () => {
    findUnique.mockResolvedValue(account({ sessionVersion: 3 }));
    const auth = await authenticateAddEmailRequest(req(), { now: NOW });
    expect(auth.response?.status).toBe(401);
    expect(auth.userId).toBeUndefined();
  });

  it("refuses a deactivated account", async () => {
    findUnique.mockResolvedValue(account({ isActive: false }));
    const auth = await authenticateAddEmailRequest(req(), { now: NOW });
    expect(auth.response?.status).toBe(401);
  });

  it("refuses a deleted account", async () => {
    findUnique.mockResolvedValue(null);
    const auth = await authenticateAddEmailRequest(req(), { now: NOW });
    expect(auth.response?.status).toBe(401);
  });

  it("wants a recent sign-in, like account deletion", async () => {
    findUnique.mockResolvedValue(
      account({
        lastAuthenticatedAt: minutesAgo(ADD_EMAIL_RECENT_AUTH_MINUTES + 1),
      })
    );
    const auth = await authenticateAddEmailRequest(req(), { now: NOW });
    expect(auth.response?.status).toBe(403);
    await expect(auth.response?.json()).resolves.toMatchObject({
      code: "RECENT_AUTHENTICATION_REQUIRED",
    });
  });

  it("an account that never recorded a sign-in is not recent", async () => {
    findUnique.mockResolvedValue(account({ lastAuthenticatedAt: null }));
    const auth = await authenticateAddEmailRequest(req(), { now: NOW });
    expect(auth.response?.status).toBe(403);
  });

  it("does not loosen the gate for an account whose typed email is unconfirmed", async () => {
    findUnique.mockResolvedValue(account({ email: "typed@example.com" }));
    jest.mocked(getEmailVerificationStatus).mockResolvedValue({
      email: "typed@example.com",
      verified: false,
      required: true,
    });
    const auth = await authenticateAddEmailRequest(req(), { now: NOW });
    expect(auth.response?.status).toBe(403);
    await expect(auth.response?.json()).resolves.toMatchObject({
      code: "EMAIL_VERIFICATION_REQUIRED",
    });
  });
});

describe("authenticateAddEmailRequest for the confirm route (no recent sign-in)", () => {
  const confirmAuth = () =>
    authenticateAddEmailRequest(req(), {
      now: NOW,
      requireRecentSignIn: false,
    });

  it("lets a session signed in two hours ago through", async () => {
    findUnique.mockResolvedValue(
      account({ lastAuthenticatedAt: minutesAgo(120) })
    );
    expect(await confirmAuth()).toEqual({ userId: "x-user" });
  });

  it("lets a session with no recorded sign-in through", async () => {
    findUnique.mockResolvedValue(account({ lastAuthenticatedAt: null }));
    expect(await confirmAuth()).toEqual({ userId: "x-user" });
  });

  it.each([
    ["signed out", () => jest.mocked(getToken).mockResolvedValue(null)],
    [
      "revoked",
      () => findUnique.mockResolvedValue(account({ sessionVersion: 9 })),
    ],
    [
      "deactivated",
      () => findUnique.mockResolvedValue(account({ isActive: false })),
    ],
  ])("still refuses a session that is %s", async (_name, arrange) => {
    arrange();
    const auth = await confirmAuth();
    expect(auth.response?.status).toBe(401);
  });
});
