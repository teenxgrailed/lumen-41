import { getServerSession } from "next-auth/next";
import { redirect } from "next/navigation";

import StartPage from "@/app/start/page";

import { prisma } from "@/lib/prisma";

jest.mock("next-auth/next", () => ({ getServerSession: jest.fn() }));
jest.mock("next/navigation", () => ({ redirect: jest.fn() }));
jest.mock("@/lib/auth/auth-options", () => ({ getAuthOptions: jest.fn() }));
jest.mock("@/components/onboarding/Ob3Flow", () => ({ Ob3Flow: () => null }));
jest.mock("@/components/needt3/auth/OnboardingMap", () => ({
  OnboardingMap: () => null,
}));
jest.mock("@/components/needt3/auth/KeepProPreview", () => ({
  KeepProPreview: () => null,
}));
jest.mock("@/lib/prisma", () => ({
  prisma: { user: { findUnique: jest.fn() } },
}));

const render = () => StartPage({ searchParams: Promise.resolve({}) });

beforeEach(() => jest.clearAllMocks());

describe("/start for an account that signed in without an email (X)", () => {
  it("goes to the app, whose gate asks for the address", async () => {
    jest
      .mocked(getServerSession)
      .mockResolvedValue({ user: { id: "x-user" } } as never);
    jest
      .mocked(prisma.user.findUnique)
      .mockResolvedValue({ email: null, emailVerified: null } as never);
    await render();
    expect(redirect).toHaveBeenCalledWith("/today");
  });

  it("an account with an address still gets the flow", async () => {
    jest
      .mocked(getServerSession)
      .mockResolvedValue({ user: { id: "u" } } as never);
    jest.mocked(prisma.user.findUnique).mockResolvedValue({
      email: "a@x.test",
      emailVerified: null,
    } as never);
    await render();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("a visitor with no session gets the flow", async () => {
    jest.mocked(getServerSession).mockResolvedValue(null);
    await render();
    expect(redirect).not.toHaveBeenCalled();
  });
});
