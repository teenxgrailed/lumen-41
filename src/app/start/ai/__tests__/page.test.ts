import { getServerSession } from "next-auth/next";
import { redirect } from "next/navigation";

import ConnectAiPage from "@/app/start/ai/page";
import { claimConnectAiOffer } from "@/services/onboarding/connect-ai-offer";

import { safeCallbackPath } from "@/lib/auth/callback-url";

jest.mock("next-auth/next", () => ({ getServerSession: jest.fn() }));
jest.mock("next/navigation", () => ({
  redirect: jest.fn(() => {
    throw new Error("redirect");
  }),
}));
jest.mock("@/lib/auth/auth-options", () => ({ getAuthOptions: jest.fn() }));
jest.mock("@/services/onboarding/connect-ai-offer", () => ({
  claimConnectAiOffer: jest.fn(),
}));
jest.mock("@/components/needt3/auth/OnboardingMap", () => ({
  ConnectAiScreen: () => null,
}));

const render = (next?: string) =>
  ConnectAiPage({ searchParams: Promise.resolve({ next }) });

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(getServerSession)
    .mockResolvedValue({ user: { id: "u" } } as never);
});

it("draws the screen when the offer is claimed", async () => {
  jest.mocked(claimConnectAiOffer).mockResolvedValue(true);
  const el = await render("/connections");
  expect((el as { props: { next: string } }).props.next).toBe("/connections");
  expect(redirect).not.toHaveBeenCalled();
});

it("goes straight on when it is not due (seen, connected, flag off)", async () => {
  jest.mocked(claimConnectAiOffer).mockResolvedValue(false);
  await expect(render("/calendar")).rejects.toThrow("redirect");
  expect(redirect).toHaveBeenCalledWith("/calendar");
});

it("never leads off the site", async () => {
  jest.mocked(claimConnectAiOffer).mockResolvedValue(false);
  await expect(render("https://evil.test/x")).rejects.toThrow("redirect");
  expect(redirect).toHaveBeenCalledWith(safeCallbackPath(null));
});

it("without a session claims nothing", async () => {
  jest.mocked(getServerSession).mockResolvedValue(null);
  await expect(render("/calendar")).rejects.toThrow("redirect");
  expect(claimConnectAiOffer).not.toHaveBeenCalled();
});
