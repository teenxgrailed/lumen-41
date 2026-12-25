import { getToken } from "next-auth/jwt";
import { NextRequest } from "next/server";

import { authenticateAccountRequest } from "@/lib/auth/account-request-auth";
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
const req = () =>
  new NextRequest("http://localhost/api/account/deletion", { method: "POST" });

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(getToken)
    .mockImplementation((async ({ raw }: { raw?: boolean }) =>
      raw ? "raw-jwt" : { sub: "u", sessionVersion: 0 }) as never);
  jest
    .mocked(getEmailVerificationStatus)
    .mockResolvedValue({ email: null, verified: false, required: true });
});

const row = (email: string | null) => ({
  id: "u",
  email,
  isActive: true,
  sessionVersion: 0,
  lastAuthenticatedAt: null,
});

describe("authenticateAccountRequest for an account with no email", () => {
  it("blocks it by default, as before", async () => {
    findUnique.mockResolvedValue(row(null));
    const auth = await authenticateAccountRequest(req());
    expect(auth.response?.status).toBe(403);
  });

  it("lets it through when the route says an account without an address may use it (deletion)", async () => {
    findUnique.mockResolvedValue(row(null));
    const auth = await authenticateAccountRequest(req(), {
      allowWithoutEmail: true,
    });
    expect(auth.response).toBeUndefined();
    expect(auth.user?.id).toBe("u");
    expect(auth).toHaveProperty("sessionHash");
  });

  it("still holds an account with an unconfirmed email, even with the option", async () => {
    findUnique.mockResolvedValue(row("typed@example.com"));
    jest.mocked(getEmailVerificationStatus).mockResolvedValue({
      email: "typed@example.com",
      verified: false,
      required: true,
    });
    const auth = await authenticateAccountRequest(req(), {
      allowWithoutEmail: true,
    });
    expect(auth.response?.status).toBe(403);
  });

  it("still refuses a revoked session with the option", async () => {
    findUnique.mockResolvedValue({ ...row(null), sessionVersion: 2 });
    const auth = await authenticateAccountRequest(req(), {
      allowWithoutEmail: true,
    });
    expect(auth.response?.status).toBe(401);
  });
});
