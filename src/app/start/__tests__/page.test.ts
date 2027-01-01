import { getServerSession } from "next-auth/next";
import { redirect } from "next/navigation";

import StartPage from "@/app/start/page";

import { EARLY_LINE_SCRIPT } from "@/components/onboarding/ob3-early-tap";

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

describe("addresses of screens the setup no longer has", () => {
  const open = (step: string) =>
    StartPage({ searchParams: Promise.resolve({ step }) }) as Promise<{
      props: { children: unknown };
    }>;
  const signIn = () => {
    jest
      .mocked(getServerSession)
      .mockResolvedValue({ user: { id: "u" } } as never);
    jest.mocked(prisma.user.findUnique).mockResolvedValue({
      email: "a@x.test",
      emailVerified: new Date(),
    } as never);
  };

  it.each(["plans", "card", "gift", "bar"])(
    "?step=%s with an account opens the end",
    async (old) => {
      signIn();
      const page = await open(old);
      expect(redirect).not.toHaveBeenCalled();
      expect(page.props.children).toMatchObject({
        props: { startStep: "opening" },
      });
    }
  );

  it("?step=plans without an account goes to the account screen", async () => {
    jest.mocked(getServerSession).mockResolvedValue(null);
    await open("plans");
    expect(redirect).toHaveBeenCalledWith("/start?step=account");
  });

  it("?step=notify opens the days, with the early-typing script", async () => {
    jest.mocked(getServerSession).mockResolvedValue(null);
    const page = await open("notify");
    expect(redirect).not.toHaveBeenCalled();
    expect(page.props.children).toMatchObject([
      { props: { dangerouslySetInnerHTML: { __html: EARLY_LINE_SCRIPT } } },
      { props: { startStep: "days" } },
    ]);
  });
});
