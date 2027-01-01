import { NextRequest } from "next/server";

import { encryptSecret } from "@/services/ai/encryption";

import { listMailAccounts } from "@/lib/mail-db";
import { prisma } from "@/lib/prisma";

import { GET } from "../route";

jest.mock("@/lib/auth/api-auth", () => ({
  authenticateRequest: async () => ({ userId: "u" }),
}));
jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() },
}));
jest.mock("@/lib/mail-db", () => ({ listMailAccounts: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  prisma: { mailAccount: { findMany: jest.fn() } },
}));

it("returns an IMAP mailbox's settings and never its password", async () => {
  jest
    .mocked(listMailAccounts)
    .mockResolvedValue([
      { id: "m1", provider: "IMAP", address: "me@own.example" },
    ] as never);
  jest.mocked(prisma.mailAccount.findMany).mockResolvedValue([
    {
      id: "m1",
      encryptedCredentials: encryptSecret(
        JSON.stringify({
          host: "mail.own.example",
          port: 993,
          secure: true,
          username: "me",
          password: "hunter2-secret",
        })
      ),
    },
  ] as never);

  const response = await GET(
    new NextRequest("http://localhost/api/mail/accounts")
  );
  const text = await response!.text();

  expect(JSON.parse(text)[0].imap).toEqual({
    host: "mail.own.example",
    port: 993,
    secure: true,
    username: "me",
  });
  expect(text).not.toContain("hunter2");
  expect(text).not.toContain("encryptedCredentials");
});
