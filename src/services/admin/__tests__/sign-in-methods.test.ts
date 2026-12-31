import {
  type MethodUser,
  computeSignInMethods,
  cuidDate,
  getAdminSignInMethods,
} from "@/services/admin/sign-in-methods";

import { prisma } from "@/lib/prisma";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findMany: jest.fn() },
    passwordReset: { findMany: jest.fn() },
    adminAuditLog: { findMany: jest.fn() },
  },
}));

const now = new Date("2026-12-31T22:00:00Z");
const at = (iso: string) => new Date(iso);
let serial = 0;
/** An id as Prisma's cuid() makes it at that moment. */
const cuid = (iso: string) =>
  `c${at(iso).getTime().toString(36)}${String(serial++).padStart(16, "0")}`;

const none = { methods: 0, people: 0, ours: 0 };
const one = { methods: 1, people: 1, ours: 0 };

const person = (
  fields: Partial<MethodUser>,
  ...added: string[]
): MethodUser => ({
  id: "u1",
  createdAt: at("2026-10-01T10:00:00Z"),
  emailVerified: at("2026-10-01T10:05:00Z"),
  hasEmail: true,
  sessionVersion: 0,
  ours: false,
  accounts: added.map((iso) => ({ id: cuid(iso), provider: "google" })),
  ...fields,
});
const reset = (iso: string, byProvider = false) => ({
  userId: "u1",
  at: at(iso),
  byProvider,
});

describe("cuidDate", () => {
  it("reads the time an id was made", () => {
    expect(cuidDate(cuid("2026-11-02T08:30:00.123Z"), now)).toEqual(
      at("2026-11-02T08:30:00.123Z")
    );
  });

  it("reads nothing from other ids", () => {
    // A real cuid from 2018, before Needt; a cuid2-like id; a uuid.
    for (const id of [
      "cjld2cjxh0000qzrmn831i7rn",
      "tz4a98xxat96iws9zmbrgj3a",
      "6f1c2a0e-5d1b-4c58-9b53-0d6a4a0f7e11",
    ]) {
      expect(cuidDate(id, now)).toBeNull();
    }
  });
});

describe("computeSignInMethods", () => {
  it("counts a method added after a session reset", () => {
    const user = person({ sessionVersion: 1 }, "2026-11-03T09:00:00Z");
    expect(
      computeSignInMethods([user], [reset("2026-11-02T09:00:00Z")], now)
    ).toMatchObject({
      total: 1,
      withoutDate: 0,
      afterReset: one,
      resetDateUnknown: none,
      beforeConfirmation: none,
    });
  });

  it("does not count one added before the reset, or long after it", () => {
    const user = person(
      { sessionVersion: 1 },
      "2026-11-01T09:00:00Z",
      "2026-12-20T09:00:00Z"
    );
    expect(
      computeSignInMethods([user], [reset("2026-11-02T09:00:00Z")], now)
    ).toMatchObject({ total: 2, afterReset: none, resetDateUnknown: none });
  });

  it("leaves out the provider that caused the reset itself", () => {
    const user = person({ sessionVersion: 1 }, "2026-11-02T09:00:01Z");
    expect(
      computeSignInMethods([user], [reset("2026-11-02T09:00:00Z", true)], now)
        .afterReset
    ).toEqual(none);
  });

  it("keeps people whose reset has no date apart, without the sign-up day", () => {
    const user = person(
      { sessionVersion: 1 },
      "2026-10-01T10:00:00Z",
      "2026-11-03T09:00:00Z"
    );
    expect(computeSignInMethods([user], [], now)).toMatchObject({
      afterReset: none,
      resetDateUnknown: one,
    });
  });

  it("counts nothing for people who never had a reset", () => {
    const user = person({}, "2026-11-03T09:00:00Z");
    expect(computeSignInMethods([user], [], now)).toMatchObject({
      total: 1,
      afterReset: none,
      resetDateUnknown: none,
    });
  });

  it("counts a method added to a password account before confirmation", () => {
    const accounts = [
      { id: cuid("2026-10-01T10:00:00Z"), provider: "credentials" },
      { id: cuid("2026-10-01T10:02:00Z"), provider: "github" },
    ];
    expect(
      computeSignInMethods([person({ accounts, ours: true })], [], now)
        .beforeConfirmation
    ).toEqual({ methods: 1, people: 1, ours: 1 });
    // A provider sign-up that confirms an address later has no password row.
    expect(
      computeSignInMethods([person({ accounts: accounts.slice(1) })], [], now)
        .beforeConfirmation
    ).toEqual(none);
  });

  it("counts what accounts with an unconfirmed address hold now", () => {
    const accounts = [
      { id: "any-id", provider: "credentials" },
      { id: "any-other-id", provider: "twitter" },
    ];
    const held = (fields: Partial<MethodUser>) =>
      computeSignInMethods([person({ accounts, ...fields })], [], now)
        .onUnconfirmed;
    expect(held({ emailVerified: null })).toEqual(one);
    expect(held({})).toEqual(none);
    expect(held({ emailVerified: null, hasEmail: false })).toEqual(none);
    expect(
      held({ emailVerified: null, accounts: accounts.slice(0, 1) })
    ).toEqual(none);
  });

  it("says how many methods have no readable date", () => {
    const accounts = [{ id: "other", provider: "google" }];
    const sums = computeSignInMethods([person({ accounts })], [], now);
    expect(sums).toMatchObject({ total: 1, withoutDate: 1 });
    expect(sums.notes).toHaveLength(3);
  });
});

it("reads used password resets and audit rows, and answers with sums only", async () => {
  jest.mocked(prisma.user.findMany).mockResolvedValue([
    {
      ...person({ sessionVersion: 2 }, "2026-11-03T09:00:00Z"),
      id: "person-id",
      email: "person@mail.ch",
      role: "user",
      sandboxKind: null,
      internal: false,
    },
  ] as never);
  jest
    .mocked(prisma.passwordReset.findMany)
    .mockResolvedValue([
      { userId: "person-id", usedAt: at("2026-11-02T09:00:00Z") },
    ] as never);
  jest.mocked(prisma.adminAuditLog.findMany).mockResolvedValue([
    {
      targetUserId: "person-id",
      action: "user.sign_out_everywhere",
      createdAt: at("2026-10-20T09:00:00Z"),
    },
  ] as never);
  const sums = await getAdminSignInMethods(now);
  expect(sums).toMatchObject({ afterReset: one, resetDateUnknown: none });
  expect(JSON.stringify(sums)).not.toMatch(/person-id|mail\.ch|google/);
});
