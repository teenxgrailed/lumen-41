import { createReadOnlyGate } from "../trial-mail-dry-run-prisma";

/** A client that records the statements its transaction runs. */
function fakeClient(readOnly = "on") {
  const log: string[] = [];
  const tx = {
    $executeRawUnsafe: jest.fn(async (sql: string) => log.push(sql)),
    $queryRawUnsafe: jest.fn(async (sql: string) => {
      log.push(sql);
      return [{ ro: readOnly }];
    }),
    user: {
      findMany: jest.fn(async () => {
        log.push("user.findMany");
        return [];
      }),
    },
  };
  const client = {
    $transaction: jest.fn(async (work: (t: typeof tx) => Promise<unknown>) =>
      work(tx)
    ),
    $disconnect: jest.fn(async () => undefined),
    user: { findMany: jest.fn() },
  };
  return { client, log };
}

type Users = { user: { findMany: () => Promise<unknown[]> } };

it("makes the transaction read only before anything reads", async () => {
  const { client, log } = fakeClient();
  const gate = createReadOnlyGate(() => client as never);
  const db = gate.prisma as unknown as Users;

  await gate.readOnly(() => db.user.findMany());

  expect(log).toEqual([
    "SET TRANSACTION READ ONLY",
    "SELECT current_setting('transaction_read_only') AS ro",
    "user.findMany",
  ]);
  // Nothing goes round the transaction.
  expect(client.user.findMany).not.toHaveBeenCalled();
  expect(client.$disconnect).toHaveBeenCalled();
});

it("stops when the database does not confirm read only", async () => {
  const { client, log } = fakeClient("off");
  const gate = createReadOnlyGate(() => client as never);
  const work = jest.fn();

  await expect(gate.readOnly(work)).rejects.toThrow("not read only");
  expect(work).not.toHaveBeenCalled();
  expect(log).not.toContain("user.findMany");
});

it("refuses access outside the transaction, and raw statements inside", async () => {
  const { client } = fakeClient();
  const gate = createReadOnlyGate(() => client as never);
  const db = gate.prisma as unknown as Record<string, unknown>;

  expect(() => db.user).toThrow("outside the read-only transaction");
  await gate.readOnly(async () => {
    expect(() => db.$executeRawUnsafe).toThrow("not available");
    expect(() => db.$transaction).toThrow("not available");
  });
  expect(() => db.user).toThrow("outside the read-only transaction");
});
