import { NextRequest } from "next/server";

import { encryptSecret } from "@/services/ai/encryption";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { prisma } from "@/lib/prisma";

import { GET } from "../route";

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() },
}));
jest.mock("@/lib/prisma", () => ({
  prisma: { mailAccount: { findMany: jest.fn() } },
}));

const mailbox = () => ({
  id: "m1",
  userId: "owner",
  provider: "IMAP",
  address: "me@own.example",
  status: "ACTIVE",
  encryptedCredentials: encryptSecret(
    JSON.stringify({
      host: "mail.own.example",
      port: 993,
      secure: true,
      username: "me-login",
      password: "hunter2-secret",
    })
  ),
});

/** Answers as the database would: only the rows of the asked user. */
beforeEach(() => {
  jest.mocked(prisma.mailAccount.findMany).mockImplementation(((args: {
    where: { userId?: string };
    select: Record<string, unknown>;
  }) => {
    const rows = [mailbox()].filter((row) => row.userId === args.where.userId);
    return Promise.resolve(
      rows.map((row) =>
        Object.fromEntries(
          Object.entries(row).filter(([key]) => key in args.select)
        )
      )
    );
  }) as never);
});

/** Signed in as `userId`, inside the workspace the owner also belongs to. */
async function list(userId: string) {
  jest.mocked(authenticateRequest).mockResolvedValue({
    userId,
    workspace: { workspaceId: "shared", role: "ADMIN" },
  } as never);
  const response = await GET(
    new NextRequest("http://localhost/api/mail/accounts")
  );
  return response!.text();
}

it("gives the owner an IMAP mailbox's settings and never its password", async () => {
  const text = await list("owner");

  expect(JSON.parse(text)[0].imap).toEqual({
    host: "mail.own.example",
    port: 993,
    secure: true,
    username: "me-login",
  });
  expect(text).not.toContain("hunter2");
  expect(text).not.toContain("encryptedCredentials");
});

it("gives another workspace member nothing of it", async () => {
  const text = await list("member");

  expect(JSON.parse(text)).toEqual([]);
  expect(text).not.toContain("own.example");
});
