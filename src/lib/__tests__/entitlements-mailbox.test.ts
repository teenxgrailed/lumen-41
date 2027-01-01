import {
  MailAccountStatus,
  MailProvider,
  SubscriptionPlan,
  SubscriptionStatus,
} from "@prisma/client";

import { canAddMailbox } from "@/lib/entitlements";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    mailAccount: { count: jest.fn(), findUnique: jest.fn() },
  },
}));

const db = prisma as unknown as {
  user: { findUnique: jest.Mock };
  mailAccount: { count: jest.Mock; findUnique: jest.Mock };
};

let mailboxes: { address: string; status: MailAccountStatus }[] = [];
const connect = (address: string) =>
  mailboxes.push({ address, status: MailAccountStatus.ACTIVE });
const disconnect = (address: string) => {
  mailboxes.find((m) => m.address === address)!.status =
    MailAccountStatus.DISCONNECTED;
};
const ask = (address: string) =>
  canAddMailbox("u1", { provider: MailProvider.IMAP, address });

beforeEach(() => {
  mailboxes = [];
  db.user.findUnique.mockResolvedValue({
    subscription: {
      plan: SubscriptionPlan.PRO,
      status: SubscriptionStatus.ACTIVE,
      currentPeriodEnd: new Date("2999-01-01"),
    },
    trialGrant: null,
  });
  db.mailAccount.count.mockImplementation(
    async ({ where }: { where: { status?: { not: MailAccountStatus } } }) =>
      mailboxes.filter((m) => m.status !== where.status?.not).length
  );
  db.mailAccount.findUnique.mockImplementation(
    async ({
      where,
    }: {
      where: { userId_provider_address: { address: string } };
    }) =>
      mailboxes.find(
        (m) => m.address === where.userId_provider_address.address
      ) ?? null
  );
});

describe("canAddMailbox", () => {
  it("counts connected mailboxes only", async () => {
    ["a@x", "b@x", "c@x"].forEach(connect);
    disconnect("b@x");
    await expect(ask("d@x")).resolves.toMatchObject({
      allowed: true,
      used: 2,
    });
  });

  it("refuses a fourth connected mailbox", async () => {
    ["a@x", "b@x", "c@x"].forEach(connect);
    await expect(ask("d@x")).resolves.toMatchObject({ allowed: false });
  });

  it("lets a counted mailbox be repaired at the limit", async () => {
    ["a@x", "b@x", "c@x"].forEach(connect);
    mailboxes[0].status = MailAccountStatus.ERROR;
    await expect(ask("a@x")).resolves.toMatchObject({ allowed: true });
  });

  it("counts bringing a disconnected one back as adding", async () => {
    ["a@x", "b@x", "c@x"].forEach(connect);
    disconnect("b@x");
    connect("d@x");
    await expect(ask("b@x")).resolves.toMatchObject({ allowed: false });
  });
});
