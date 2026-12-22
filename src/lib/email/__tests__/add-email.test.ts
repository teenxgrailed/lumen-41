import { confirmAddedEmail, requestAddEmail } from "../add-email";
import { EmailService } from "../email-service";
import { parseTypedEmail } from "../typed-email";

/*
 * "Add your email" for an account that signed in without one. The database is
 * a small in-memory stand-in so the rules read as behaviour: what is stored,
 * what is mailed, who may confirm, and that a typed address never reaches the
 * account before it is confirmed.
 */

type UserRow = {
  id: string;
  email: string | null;
  emailVerified: Date | null;
  name: string | null;
};
type TokenRow = { identifier: string; token: string; expires: Date };

const db = {
  users: [] as UserRow[],
  tokens: [] as TokenRow[],
  accounts: [] as { userId: string; provider: string }[],
  trials: [] as string[],
  defaults: [] as string[],
};

const matchesEmail = (row: UserRow, where: { email?: { equals: string } }) =>
  where.email
    ? row.email?.toLowerCase() === where.email.equals.toLowerCase()
    : true;

const store = {
  user: {
    findUnique: async ({ where }: { where: { id: string } }) =>
      db.users.find((u) => u.id === where.id) ?? null,
    findFirst: async ({ where }: { where: { email?: { equals: string } } }) =>
      db.users.find((u) => matchesEmail(u, where)) ?? null,
    update: async ({
      where,
      data,
    }: {
      where: { id: string };
      data: Partial<UserRow>;
    }) => Object.assign(db.users.find((u) => u.id === where.id)!, data),
  },
  account: {
    findMany: async ({ where }: { where: { userId: string } }) =>
      db.accounts.filter((a) => a.userId === where.userId),
  },
  verificationToken: {
    create: async ({ data }: { data: TokenRow }) => {
      db.tokens.push({ ...data });
      return data;
    },
    findFirst: async ({
      where,
    }: {
      where: { token: string; identifier: { startsWith: string } };
    }) =>
      db.tokens.find(
        (t) =>
          t.token === where.token &&
          t.identifier.startsWith(where.identifier.startsWith)
      ) ?? null,
    findUnique: async ({
      where,
    }: {
      where: { identifier_token: { identifier: string; token: string } };
    }) =>
      db.tokens.find(
        (t) =>
          t.identifier === where.identifier_token.identifier &&
          t.token === where.identifier_token.token
      ) ?? null,
    delete: async ({
      where,
    }: {
      where: { identifier_token: { identifier: string; token: string } };
    }) => {
      db.tokens = db.tokens.filter(
        (t) =>
          !(
            t.identifier === where.identifier_token.identifier &&
            t.token === where.identifier_token.token
          )
      );
    },
    deleteMany: async ({
      where,
    }: {
      where: {
        identifier: string | { startsWith: string };
        token?: string | { not: string };
      };
    }) => {
      db.tokens = db.tokens.filter((t) => {
        const byId =
          typeof where.identifier === "string"
            ? t.identifier === where.identifier
            : t.identifier.startsWith(where.identifier.startsWith);
        const byToken =
          where.token === undefined
            ? true
            : typeof where.token === "string"
              ? t.token === where.token
              : t.token !== where.token.not;
        return !(byId && byToken);
      });
    },
  },
};

jest.mock("@/lib/prisma", () => ({
  get prisma() {
    return store;
  },
}));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("@/lib/umami-server", () => ({ sendUmamiTrialStarted: jest.fn() }));
jest.mock("@/lib/auth/new-account-defaults", () => ({
  ensureNewAccountDefaults: jest.fn(async (id: string) => {
    db.defaults.push(id);
  }),
}));
jest.mock("@/lib/trials/trial-service", () => ({
  runTrialTransaction: (fn: (tx: typeof store) => unknown) => fn(store),
  startTrialWithOutcome: jest.fn(
    async (_tx: unknown, input: { userId: string }) => {
      db.trials.push(input.userId);
      return { grant: { id: "g" }, created: true };
    }
  ),
}));
jest.mock("../email-service", () => ({
  EmailService: { sendEmail: jest.fn(async () => ({ jobId: "j" })) },
}));

const sendEmail = jest.mocked(EmailService.sendEmail);
const BASE = "https://use.needt.app";
const X_USER = "x-user";

function sentTokenFor(to: string) {
  const call = sendEmail.mock.calls.find(([m]) => m.to === to)!;
  const url = new URL(
    /https?:\/\/[^\s"<>]*\/auth\/confirm-email\?[^\s"<>]*/
      .exec(String(call[0].html ?? call[0].text))![0]
      .replaceAll("&amp;", "&")
  );
  return {
    email: url.searchParams.get("email")!,
    token: url.searchParams.get("token")!,
    add: url.searchParams.get("add"),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  db.users = [
    { id: X_USER, email: null, emailVerified: null, name: "Xena" },
    {
      id: "owner",
      email: "owner@example.com",
      emailVerified: new Date(),
      name: "Olga",
    },
    { id: "other-x", email: null, emailVerified: null, name: "Other" },
    { id: "pw", email: "pw@example.com", emailVerified: null, name: "Pw" },
  ];
  db.tokens = [];
  db.accounts = [
    { userId: "owner", provider: "google" },
    { userId: "owner", provider: "email-code" },
  ];
  db.trials = [];
  db.defaults = [];
});

describe("parseTypedEmail", () => {
  it("normalises and refuses what is not an address", () => {
    expect(parseTypedEmail("  Ana@Example.COM ")).toBe("ana@example.com");
    expect(parseTypedEmail("no-at-sign")).toBeNull();
    expect(parseTypedEmail("a@b")).toBeNull();
    expect(parseTypedEmail(42)).toBeNull();
    expect(parseTypedEmail(`${"a".repeat(250)}@example.com`)).toBeNull();
  });
});

describe("requestAddEmail", () => {
  it("mails the typed address and writes it nowhere on the account", async () => {
    const result = await requestAddEmail({
      userId: X_USER,
      email: "new@example.com",
      baseUrl: BASE,
    });
    expect(result).toBe("sent");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0].to).toBe("new@example.com");
    expect(sentTokenFor("new@example.com").add).toBe("1");
    // Typed is not confirmed: the account has no address, no verification,
    // no trial and no settings rows yet.
    const user = db.users.find((u) => u.id === X_USER)!;
    expect(user.email).toBeNull();
    expect(user.emailVerified).toBeNull();
    expect(db.trials).toEqual([]);
    expect(db.defaults).toEqual([]);
    // The pending request is bound to this account and this address.
    expect(db.tokens).toHaveLength(1);
    expect(db.tokens[0].identifier).toBe(`add-email:${X_USER}:new@example.com`);
    expect(db.tokens[0].token).not.toBe(sentTokenFor("new@example.com").token);
  });

  it("keeps one open request per account", async () => {
    await requestAddEmail({
      userId: X_USER,
      email: "a@example.com",
      baseUrl: BASE,
    });
    await requestAddEmail({
      userId: X_USER,
      email: "b@example.com",
      baseUrl: BASE,
    });
    expect(db.tokens.map((t) => t.identifier)).toEqual([
      `add-email:${X_USER}:b@example.com`,
    ]);
  });

  it("answers the same for an address that has an account, and never links", async () => {
    const taken = await requestAddEmail({
      userId: X_USER,
      email: "Owner@Example.com",
      baseUrl: BASE,
    });
    const fresh = await requestAddEmail({
      userId: "other-x",
      email: "fresh@example.com",
      baseUrl: BASE,
    });
    expect(taken).toBe(fresh);
    // No pending request, nothing written to either account.
    expect(db.tokens.some((t) => t.identifier.includes("owner@"))).toBe(false);
    expect(db.users.find((u) => u.id === X_USER)!.email).toBeNull();
    expect(db.users.find((u) => u.id === "owner")!.email).toBe(
      "owner@example.com"
    );
    // The owner is told how to sign in to their own account.
    const mail = sendEmail.mock.calls.find(
      ([m]) => m.to === "owner@example.com"
    )!;
    expect(mail[0].html).toContain(`${BASE}/auth/signin`);
    expect(mail[0].html).toContain("Google");
    expect(mail[0].html).toContain("an email code");
    // And no confirmation link went to the typed address of the other case.
    expect(String(mail[0].html)).not.toContain("add=1");
  });

  it("is not a way to change an address", async () => {
    expect(
      await requestAddEmail({
        userId: "pw",
        email: "x@example.com",
        baseUrl: BASE,
      })
    ).toBe("not_eligible");
    expect(
      await requestAddEmail({
        userId: "owner",
        email: "x@example.com",
        baseUrl: BASE,
      })
    ).toBe("not_eligible");
    expect(sendEmail).not.toHaveBeenCalled();
    expect(db.tokens).toEqual([]);
  });

  it("an earlier link stops working after any new request, taken or free", async () => {
    // Free then free: the first link is gone.
    await requestAddEmail({
      userId: X_USER,
      email: "a@example.com",
      baseUrl: BASE,
    });
    const first = sentTokenFor("a@example.com");
    sendEmail.mockClear();
    await requestAddEmail({
      userId: X_USER,
      email: "b@example.com",
      baseUrl: BASE,
    });
    expect((await confirmAddedEmail({ userId: X_USER, ...first })).status).toBe(
      "invalid"
    );

    // Free then taken: the first link is gone too, so a link that still works
    // cannot tell the asker that the second address has an account.
    sendEmail.mockClear();
    await requestAddEmail({
      userId: "other-x",
      email: "c@example.com",
      baseUrl: BASE,
    });
    const second = sentTokenFor("c@example.com");
    await requestAddEmail({
      userId: "other-x",
      email: "owner@example.com",
      baseUrl: BASE,
    });
    expect(
      (await confirmAddedEmail({ userId: "other-x", ...second })).status
    ).toBe("invalid");
    // Both branches leave the same state for the asker: nothing pending after
    // "taken", only the newest request after "free".
    expect(db.tokens.filter((t) => t.identifier.includes("other-x"))).toEqual(
      []
    );
    expect(db.tokens.filter((t) => t.identifier.includes(X_USER))).toHaveLength(
      1
    );
  });

  it("a failed send keeps the link the person already has", async () => {
    await requestAddEmail({
      userId: X_USER,
      email: "a@example.com",
      baseUrl: BASE,
    });
    const first = sentTokenFor("a@example.com");

    // A new address whose mail fails.
    sendEmail.mockRejectedValueOnce(new Error("smtp down"));
    await expect(
      requestAddEmail({ userId: X_USER, email: "b@example.com", baseUrl: BASE })
    ).rejects.toThrow("smtp down");
    // An address that has an account whose mail fails.
    sendEmail.mockRejectedValueOnce(new Error("smtp down"));
    await expect(
      requestAddEmail({
        userId: X_USER,
        email: "owner@example.com",
        baseUrl: BASE,
      })
    ).rejects.toThrow("smtp down");

    expect(db.tokens.map((t) => t.identifier)).toEqual([
      `add-email:${X_USER}:a@example.com`,
    ]);
    expect((await confirmAddedEmail({ userId: X_USER, ...first })).status).toBe(
      "verified"
    );
  });

  it("the mail to the typed address names nobody and promises no trial", async () => {
    db.users.find((u) => u.id === X_USER)!.name = "Totally <b>Evil</b> Name";
    await requestAddEmail({
      userId: X_USER,
      email: "new@example.com",
      baseUrl: BASE,
    });
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.subject).not.toMatch(/14 days|Pro|trial/i);
    const body = `${mail.html ?? ""}${mail.text ?? ""}`;
    expect(body).not.toContain("Evil");
    expect(body).not.toContain("Xena");
    expect(body).not.toMatch(/14 days|start .*Pro/i);
  });

  it("drops the pending request when the mail cannot be sent", async () => {
    sendEmail.mockRejectedValueOnce(new Error("smtp down"));
    await expect(
      requestAddEmail({
        userId: X_USER,
        email: "new@example.com",
        baseUrl: BASE,
      })
    ).rejects.toThrow("smtp down");
    expect(db.tokens).toEqual([]);
  });
});

describe("confirmAddedEmail", () => {
  async function ask(userId = X_USER, email = "new@example.com") {
    await requestAddEmail({ userId, email, baseUrl: BASE });
    return sentTokenFor(email);
  }

  it("confirms, starts the trial once and carries on like any new account", async () => {
    const link = await ask();
    const result = await confirmAddedEmail({ userId: X_USER, ...link });
    expect(result).toEqual({ status: "verified", trial: true });
    const user = db.users.find((u) => u.id === X_USER)!;
    expect(user.email).toBe("new@example.com");
    expect(user.emailVerified).toBeInstanceOf(Date);
    expect(db.trials).toEqual([X_USER]);
    expect(db.defaults).toEqual([X_USER]);
    expect(db.tokens).toEqual([]);
    // The welcome mail goes to the confirmed address.
    expect(sendEmail.mock.calls.at(-1)![0].to).toBe("new@example.com");
  });

  it("works once", async () => {
    const link = await ask();
    await confirmAddedEmail({ userId: X_USER, ...link });
    const again = await confirmAddedEmail({ userId: X_USER, ...link });
    expect(again.status).toBe("invalid");
    expect(db.trials).toEqual([X_USER]);
  });

  it("expires", async () => {
    const link = await ask();
    const later = new Date(Date.now() + 25 * 60 * 60 * 1000);
    const result = await confirmAddedEmail({
      userId: X_USER,
      ...link,
      now: later,
    });
    expect(result).toEqual({ status: "expired", trial: false });
    expect(db.users.find((u) => u.id === X_USER)!.email).toBeNull();
    expect(db.trials).toEqual([]);
    expect(db.tokens).toEqual([]);
  });

  it("is bound to the account that asked: another account cannot spend it", async () => {
    const link = await ask();
    const result = await confirmAddedEmail({ userId: "other-x", ...link });
    // Told apart from a dead link, so the page can offer to switch account.
    expect(result.status).toBe("other_account");
    expect(db.users.find((u) => u.id === "other-x")!.email).toBeNull();
    expect(db.users.find((u) => u.id === X_USER)!.email).toBeNull();
    expect(db.trials).toEqual([]);
    // The rightful account can still use its link.
    expect((await confirmAddedEmail({ userId: X_USER, ...link })).status).toBe(
      "verified"
    );
  });

  it("is bound to the address that was mailed", async () => {
    const link = await ask();
    const result = await confirmAddedEmail({
      userId: X_USER,
      email: "someone-else@example.com",
      token: link.token,
    });
    expect(result.status).toBe("invalid");
    expect(db.users.find((u) => u.id === X_USER)!.email).toBeNull();
  });

  it("refuses a guessed token", async () => {
    await ask();
    const result = await confirmAddedEmail({
      userId: X_USER,
      email: "new@example.com",
      token: "guess",
    });
    expect(result.status).toBe("invalid");
  });

  it("does not take an address that got an account in the meantime", async () => {
    const link = await ask();
    db.users.push({
      id: "late",
      email: "new@example.com",
      emailVerified: new Date(),
      name: "Late",
    });
    const result = await confirmAddedEmail({ userId: X_USER, ...link });
    expect(result.status).toBe("invalid");
    expect(db.users.find((u) => u.id === X_USER)!.email).toBeNull();
    expect(db.trials).toEqual([]);
    expect(db.tokens).toEqual([]);
  });

  it("never replaces an address the account got by another way", async () => {
    const link = await ask();
    db.users.find((u) => u.id === X_USER)!.email = "got@example.com";
    const result = await confirmAddedEmail({ userId: X_USER, ...link });
    expect(result.status).toBe("invalid");
    expect(db.users.find((u) => u.id === X_USER)!.email).toBe(
      "got@example.com"
    );
  });
});
