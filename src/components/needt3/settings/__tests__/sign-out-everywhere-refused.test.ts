import { signOutEverywhere } from "../sign-out-everywhere";

jest.mock("@/lib/auth/client-sign-out", () => ({ signOutOfNeedt: jest.fn() }));
jest.mock("@/lib/notifications", () => ({ notify: { error: jest.fn() } }));

const revoked = async () => ({ ok: true }) as Response;

it("is not done when the sign-out of this browser was refused", async () => {
  await expect(
    signOutEverywhere({ fetch: revoked, signOut: async () => false })
  ).resolves.toBe(false);
});
