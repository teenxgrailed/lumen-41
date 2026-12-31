import { getToken } from "next-auth/jwt";
import { NextRequest } from "next/server";

import { POST } from "@/app/api/onboarding/plan/route";

import { forgetSessionState } from "@/lib/auth/session-version";
import { previewWeek } from "@/lib/onboarding/server";
import { prisma } from "@/lib/prisma";

jest.mock("next-auth/jwt", () => ({ getToken: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  prisma: { user: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("@/lib/security/rate-limit", () => ({
  enforceRateLimits: jest.fn(async () => null),
  ipRule: jest.fn(),
}));
jest.mock("@/lib/onboarding/server", () => ({
  previewWeek: jest.fn(async () => ({ blocks: [] })),
}));
jest.mock("@/lib/onboarding/answers", () => ({
  onboardingAnswersSchema: jest.requireActual("zod").z.object({}),
  planBlocker: () => null,
}));

/** Whose calendar the week is planned around. */
async function plannedFor() {
  const response = await POST(
    new NextRequest("http://localhost/api/onboarding/plan", {
      method: "POST",
      body: JSON.stringify({ answers: {} }),
    })
  );
  expect(response.status).toBe(200);
  return jest.mocked(previewWeek).mock.calls[0][0].userId;
}

function given(
  token: { sub: string; sessionVersion: number } | null,
  user: { isActive: boolean; sessionVersion: number } | null
) {
  jest.mocked(getToken).mockResolvedValue(token as never);
  jest.mocked(prisma.user.findUnique).mockResolvedValue(user as never);
}

beforeEach(() => {
  jest.clearAllMocks();
  forgetSessionState("user-1");
});

describe("POST /api/onboarding/plan", () => {
  it("plans around the person's own calendar with a current session", async () => {
    given(
      { sub: "user-1", sessionVersion: 2 },
      { isActive: true, sessionVersion: 2 }
    );
    expect(await plannedFor()).toBe("user-1");
  });

  it.each([
    ["is no longer current", { isActive: true, sessionVersion: 3 }],
    [
      "belongs to an account that is not active",
      { isActive: false, sessionVersion: 2 },
    ],
    ["belongs to nobody", null],
  ])("plans as for a visitor when the session %s", async (_name, user) => {
    given({ sub: "user-1", sessionVersion: 2 }, user);
    expect(await plannedFor()).toBeNull();
  });

  it("plans for a visitor without a session", async () => {
    given(null, null);
    expect(await plannedFor()).toBeNull();
  });
});
