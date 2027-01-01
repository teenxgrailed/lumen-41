/** Opening Needt's bare address: the missed "Connect your AI" comes first. */
import HomePage from "@/app/page";
import { missedConnectAiPath } from "@/services/onboarding/connect-ai-offer";

jest.mock("next-auth/next", () => ({
  getServerSession: async () => ({ user: { id: "u1" } }),
}));
jest.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
jest.mock("@/lib/auth/auth-options", () => ({
  getAuthOptions: async () => ({}),
}));
jest.mock("@/lib/needt3/request-start-screen", () => ({
  requestStartPath: async () => "/calendar",
}));
jest.mock("@/services/onboarding/connect-ai-offer", () => ({
  missedConnectAiPath: jest.fn(),
}));

it("goes by the offer when it was missed, else straight to the start screen", async () => {
  jest
    .mocked(missedConnectAiPath)
    .mockResolvedValueOnce("/start/ai?next=%2Fcalendar")
    .mockResolvedValueOnce(null);
  await expect(HomePage()).rejects.toThrow(
    "redirect:/start/ai?next=%2Fcalendar"
  );
  expect(missedConnectAiPath).toHaveBeenCalledWith("u1", "/calendar");
  await expect(HomePage()).rejects.toThrow("redirect:/calendar");
});
