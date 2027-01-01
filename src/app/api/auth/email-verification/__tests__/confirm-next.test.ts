/**
 * "Continue to Needt" must not drop somebody who confirmed in the middle of
 * /start back on its first screen: the confirm answer names the screen that
 * follows. Everybody else gets no `next` and lands in Settings.
 */
import { getToken } from "next-auth/jwt";
import { NextRequest } from "next/server";

import { POST } from "@/app/api/auth/email-verification/confirm/route";

import { confirmedNext } from "@/components/needt3/auth/link-logic";

import { requiresEmailVerificationBeforeAccess } from "@/lib/auth/email-verification-access";
import { confirmEmailVerification } from "@/lib/email/email-verification";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";

jest.mock("next-auth/jwt", () => ({ getToken: jest.fn() }));
jest.mock("@/lib/auth/auth-secret", () => ({ authSecret: () => "secret" }));
jest.mock("@/lib/auth/session-version", () => ({
  isApiSessionCurrent: jest.fn(async () => true),
}));
jest.mock("@/lib/auth/email-verification-access", () => ({
  requiresEmailVerificationBeforeAccess: jest.fn(),
}));
jest.mock("@/lib/email/email-verification", () => ({
  confirmEmailVerification: jest.fn(),
}));
jest.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    task: { findFirst: jest.fn() },
    habit: { findFirst: jest.fn() },
    project: { findFirst: jest.fn() },
    calendarFeed: { findFirst: jest.fn() },
  },
}));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const GIFT = "/start?step=opening&from=confirm";

/** The one user row, as each read of it selects. */
function account(
  over: { onboarding?: unknown; completedAt?: Date | null } = {}
) {
  jest.mocked(prisma.user.findUnique).mockResolvedValue({
    id: "user-1",
    onboardingCompletedAt: over.completedAt ?? null,
    userSettings: { onboarding: over.onboarding ?? null, prefs: null },
  } as never);
}

const confirm = async () => {
  const response = await POST(
    new NextRequest("http://localhost/api/auth/email-verification/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "New@Example.com", token: "tok" }),
    })
  );
  return (await response.json()) as { status: string; next?: string };
};

const signedInHere = () =>
  jest.mocked(getToken).mockResolvedValue({ sub: "user-1" });

beforeEach(() => {
  jest.clearAllMocks();
  account({ onboarding: { name: "Sam" } });
  jest.mocked(isFeatureEnabled).mockResolvedValue(true);
  jest.mocked(requiresEmailVerificationBeforeAccess).mockResolvedValue(true);
  jest
    .mocked(confirmEmailVerification)
    .mockResolvedValue({ status: "verified", trial: true });
  for (const model of [
    prisma.task,
    prisma.habit,
    prisma.project,
    prisma.calendarFeed,
  ])
    jest.mocked(model.findFirst).mockResolvedValue(null);
});

describe("where Continue to Needt goes after confirming", () => {
  it("the browser that signed up goes to the gift, the next screen", async () => {
    signedInHere();
    const body = await confirm();
    expect(body.next).toBe(GIFT);
    expect(confirmedNext(null, body.next)).toBe(GIFT);
  });

  it("another browser signs in first, then goes to the gift", async () => {
    jest.mocked(getToken).mockResolvedValue(null);
    const { next } = await confirm();
    expect(next).toBe(`/auth/signin?callbackUrl=${encodeURIComponent(GIFT)}`);
    expect(confirmedNext(null, next)).toBe(next);
  });

  it("a browser signed in as another account keeps to Settings", async () => {
    jest.mocked(getToken).mockResolvedValue({ sub: "somebody-else" });
    const body = await confirm();
    expect(body.next).toBeUndefined();
    expect(confirmedNext(null, body.next)).toBe(
      "/settings?emailVerification=verified"
    );
  });

  it("a remembered buy link still wins", async () => {
    signedInHere();
    const buy = "/settings?section=billing&checkout=pro-year";
    expect(confirmedNext(buy, (await confirm()).next)).toBe(
      `${buy}&emailVerification=verified`
    );
  });

  it.each([
    ["finished onboarding", () => account({ completedAt: new Date() })],
    [
      "has a task of their own",
      () =>
        jest
          .mocked(prisma.task.findFirst)
          .mockResolvedValue({ id: "t" } as never),
    ],
    [
      "starts in /setup",
      () => jest.mocked(isFeatureEnabled).mockResolvedValue(false),
    ],
    [
      "was already using the app unconfirmed and never answered",
      () => {
        account();
        jest
          .mocked(requiresEmailVerificationBeforeAccess)
          .mockResolvedValue(false);
      },
    ],
  ])("somebody who %s lands in Settings", async (_name, arrange) => {
    signedInHere();
    arrange();
    const body = await confirm();
    expect(body.next).toBeUndefined();
    expect(confirmedNext(null, body.next)).toBe(
      "/settings?emailVerification=verified"
    );
  });

  it("an unconfirmed link names no screen", async () => {
    signedInHere();
    jest
      .mocked(confirmEmailVerification)
      .mockResolvedValue({ status: "expired", trial: false });
    expect(await confirm()).toEqual({ status: "expired", trial: false });
  });

  it("a failed read still confirms", async () => {
    signedInHere();
    jest.mocked(isFeatureEnabled).mockRejectedValue(new Error("down"));
    expect(await confirm()).toEqual({ status: "verified", trial: true });
  });

  it("never follows an address off the app", () => {
    for (const bad of ["https://evil.example", "//evil.example", 7, null])
      expect(confirmedNext(null, bad)).toBe(
        "/settings?emailVerification=verified"
      );
  });
});
