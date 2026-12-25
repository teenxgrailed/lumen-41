import { prisma } from "@/lib/prisma";

import { cancelRecurringBillingForDeletion } from "../account-billing";
import { finalizeAccountDeletion } from "../account-deletion";
import { revokeExternalAccessForDeletion } from "../account-external-access";

jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("../account-billing", () => ({
  cancelRecurringBillingForDeletion: jest.fn(),
}));
jest.mock("../account-external-access", () => ({
  revokeExternalAccessForDeletion: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    accountDeletionRequest: {
      updateMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(),
  },
}));

const db = prisma as unknown as {
  accountDeletionRequest: {
    updateMany: jest.Mock;
    findUnique: jest.Mock;
    update: jest.Mock;
  };
  $transaction: jest.Mock;
};

type Call = { model: string; method: string; arg: unknown };

function fakeTransaction(calls: Call[], raw: string[], email: string | null) {
  const request = {
    id: "request-1",
    user: {
      id: "user-1",
      email,
      personalWorkspace: null,
      workspaceMemberships: [],
    },
  };
  const models: Record<string, unknown> = {};
  return new Proxy(
    {},
    {
      get(_target, model: string) {
        if (model === "$executeRaw" || model === "$queryRaw") {
          return (strings: TemplateStringsArray, ...values: unknown[]) => {
            raw.push(
              strings.reduce(
                (text, part, i) => text + part + (values[i] ?? ""),
                ""
              )
            );
            return Promise.resolve(0);
          };
        }
        if (!models[model]) {
          models[model] = new Proxy(
            {},
            {
              get(_t, method: string) {
                return (arg: unknown) => {
                  calls.push({ model, method, arg });
                  if (
                    model === "accountDeletionRequest" &&
                    method === "findUnique"
                  ) {
                    return Promise.resolve(request);
                  }
                  return Promise.resolve([]);
                };
              },
            }
          );
        }
        return models[model];
      },
    }
  );
}

describe("deleting an account that has no email (X sign-in)", () => {
  const calls: Call[] = [];
  const raw: string[] = [];

  beforeEach(() => {
    jest.clearAllMocks();
    calls.length = 0;
    raw.length = 0;
    db.accountDeletionRequest.updateMany.mockResolvedValue({ count: 1 });
    db.accountDeletionRequest.findUnique.mockResolvedValue({
      userId: "user-1",
    });
    db.accountDeletionRequest.update.mockResolvedValue({});
    jest.mocked(cancelRecurringBillingForDeletion).mockResolvedValue();
    jest.mocked(revokeExternalAccessForDeletion).mockResolvedValue({} as never);
  });

  it("still purges the logs that name the account by id", async () => {
    db.$transaction.mockImplementation(
      async (run: (tx: unknown) => Promise<void>) =>
        run(fakeTransaction(calls, raw, null))
    );
    await finalizeAccountDeletion("request-1");
    expect(
      raw.some((q) => q.includes('DELETE FROM "Log"') && q.includes("%user-1%"))
    ).toBe(true);
    // No address, so nothing is matched on one.
    expect(raw.some((q) => q.includes("ILIKE"))).toBe(false);
  });

  it("drops the open add-email request of the account", async () => {
    db.$transaction.mockImplementation(
      async (run: (tx: unknown) => Promise<void>) =>
        run(fakeTransaction(calls, raw, null))
    );
    await finalizeAccountDeletion("request-1");
    const tokens = calls.filter(
      (c) => c.model === "verificationToken" && c.method === "deleteMany"
    );
    expect(tokens.map((c) => c.arg)).toContainEqual({
      where: { identifier: { startsWith: "add-email:user-1:" } },
    });
  });

  it("an account with an address keeps the address purge and the id purge", async () => {
    db.$transaction.mockImplementation(
      async (run: (tx: unknown) => Promise<void>) =>
        run(fakeTransaction(calls, raw, "person@example.com"))
    );
    await finalizeAccountDeletion("request-1");
    expect(
      raw.some((q) => q.includes("ILIKE") && q.includes("person@example.com"))
    ).toBe(true);
    expect(raw.some((q) => q.includes("%user-1%"))).toBe(true);
  });
});
