import { getAuthOptions } from "@/lib/auth/auth-options";
import { pickUpAddedEmail } from "@/lib/auth/session-email";
import { forgetSessionState } from "@/lib/auth/session-version";
import { prisma } from "@/lib/prisma";

jest.mock("@auth/prisma-adapter", () => ({
  PrismaAdapter: jest.fn(() => ({})),
}));
jest.mock("@/lib/auth", () => ({
  getGoogleCredentials: jest.fn().mockResolvedValue({}),
  getOutlookCredentials: jest.fn().mockResolvedValue({}),
}));
jest.mock("@/lib/trials/trial-service", () => ({
  markEmailVerifiedAndStartTrial: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: { user: { findUnique: jest.fn(), updateMany: jest.fn() } },
}));

const findUnique = prisma.user.findUnique as unknown as jest.Mock;

describe("an address added after sign-in reaches the session", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    forgetSessionState("x-user");
  });

  it("copies the confirmed address onto a token that has none", async () => {
    findUnique.mockResolvedValue({ email: "ana@example.com" });
    const token = await pickUpAddedEmail({ sub: "x-user", email: null });
    expect(token.email).toBe("ana@example.com");
  });

  it("does nothing, and reads nothing, once the token has an address", async () => {
    const token = await pickUpAddedEmail({
      sub: "x-user",
      email: "old@example.com",
    });
    expect(token.email).toBe("old@example.com");
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("keeps the session when the account still has no address or the read fails", async () => {
    findUnique.mockResolvedValueOnce({ email: null });
    expect((await pickUpAddedEmail({ sub: "x-user" })).email).toBeUndefined();
    findUnique.mockRejectedValueOnce(new Error("db down"));
    expect((await pickUpAddedEmail({ sub: "x-user" })).email).toBeUndefined();
  });

  it("is what a session read does: no new sign-in needed", async () => {
    // First read: the session-version check; second: the address lookup.
    findUnique
      .mockResolvedValueOnce({ isActive: true, sessionVersion: 0 })
      .mockResolvedValueOnce({ email: "ana@example.com" });
    const options = await getAuthOptions();
    const jwt = options.callbacks?.jwt;
    if (!jwt) throw new Error("jwt callback missing");
    const token = await jwt({
      token: { sub: "x-user", sessionVersion: 0, email: null },
    } as never);
    expect(token.email).toBe("ana@example.com");
  });
});
