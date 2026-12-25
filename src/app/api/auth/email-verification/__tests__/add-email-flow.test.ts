import { getToken } from "next-auth/jwt";
import { NextRequest } from "next/server";

import { POST as confirmRoute } from "@/app/api/auth/email-verification/add-email/confirm/route";
import { POST as requestRoute } from "@/app/api/auth/email-verification/add-email/route";

import { EmailService } from "@/lib/email/email-service";

/*
 * "Add your email" walked end to end: the real routes, the real session
 * checks and the real add-email library, with an in-memory database and a
 * browser that holds (or does not hold) a session cookie. Only the sign-in
 * itself is simulated, by what the jwt callback does: a token carrying the
 * account's session version, and `lastAuthenticatedAt` set to now.
 */

type UserRow = {
  id: string;
  email: string | null;
  emailVerified: Date | null;
  name: string | null;
  isActive: boolean;
  sessionVersion: number;
  lastAuthenticatedAt: Date | null;
};
type TokenRow = { identifier: string; token: string; expires: Date };

const db = {
  users: [] as UserRow[],
  tokens: [] as TokenRow[],
  trials: [] as string[],
};
const browser: { token: { sub: string; sessionVersion: number } | null } = {
  token: null,
};

const store = {
  user: {
    findUnique: async ({ where }: { where: { id: string } }) =>
      db.users.find((u) => u.id === where.id) ?? null,
    findFirst: async ({ where }: { where: { email?: { equals: string } } }) =>
      db.users.find(
        (u) =>
          !where.email ||
          u.email?.toLowerCase() === where.email.equals.toLowerCase()
      ) ?? null,
    update: async ({
      where,
      data,
    }: {
      where: { id: string };
      data: Partial<UserRow>;
    }) => Object.assign(db.users.find((u) => u.id === where.id)!, data),
  },
  account: { findMany: async () => [] },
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

jest.mock("next-auth/jwt", () => ({ getToken: jest.fn() }));
jest.mock("@/lib/auth/auth-secret", () => ({ authSecret: () => "secret" }));
jest.mock("@/lib/prisma", () => ({
  get prisma() {
    return store;
  },
}));
jest.mock("@/lib/auth/email-verification-access", () => ({
  getEmailVerificationStatus: async (id: string) => {
    const user = db.users.find((u) => u.id === id);
    return {
      email: user?.email ?? null,
      verified: Boolean(user?.emailVerified),
      required: true,
    };
  },
}));
jest.mock("@/lib/security/rate-limit", () => ({
  accountRule: jest.fn(() => ({})),
  ipRule: jest.fn(() => ({})),
  enforceRateLimits: jest.fn(async () => null),
}));
jest.mock("@/lib/public-url", () => ({
  publicRequestUrl: () => new URL("https://use.needt.app"),
}));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("@/lib/umami-server", () => ({ sendUmamiTrialStarted: jest.fn() }));
jest.mock("@/lib/auth/new-account-defaults", () => ({
  ensureNewAccountDefaults: jest.fn(),
}));
jest.mock("@/lib/trials/trial-service", () => ({
  normalizeTrialEmail: (e: string) => e.trim().toLowerCase(),
  runTrialTransaction: (fn: (tx: typeof store) => unknown) => fn(store),
  startTrialWithOutcome: jest.fn(
    async (_tx: unknown, input: { userId: string }) => {
      db.trials.push(input.userId);
      return { grant: { id: "g" }, created: true };
    }
  ),
}));
jest.mock("@/lib/email/email-service", () => ({
  EmailService: { sendEmail: jest.fn(async () => ({ jobId: "j" })) },
}));

const sendEmail = jest.mocked(EmailService.sendEmail);
const MIN = 60_000;

function signIn(userId: string) {
  const user = db.users.find((u) => u.id === userId)!;
  user.lastAuthenticatedAt = new Date();
  browser.token = { sub: userId, sessionVersion: user.sessionVersion };
}
const signedInAgo = (userId: string, minutes: number) => {
  db.users.find((u) => u.id === userId)!.lastAuthenticatedAt = new Date(
    Date.now() - minutes * MIN
  );
};

const post = (path: string, body: object) =>
  new NextRequest(`http://localhost/api/auth/email-verification/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const ask = (email: string) => requestRoute(post("add-email", { email }));
const confirm = (link: { email: string; token: string }) =>
  confirmRoute(post("add-email/confirm", link));

function mailedLink(to: string) {
  const call = [...sendEmail.mock.calls].reverse().find(([m]) => m.to === to)!;
  const url = new URL(
    /https?:\/\/[^\s"<>]*\/auth\/confirm-email\?[^\s"<>]*/
      .exec(String(call[0].html ?? call[0].text))![0]
      .replaceAll("&amp;", "&")
  );
  return {
    email: url.searchParams.get("email")!,
    token: url.searchParams.get("token")!,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  const base = {
    emailVerified: null,
    isActive: true,
    sessionVersion: 0,
    lastAuthenticatedAt: null,
    email: null,
  };
  db.users = [
    { ...base, id: "ana-x", name: "Ana" },
    { ...base, id: "bob-x", name: "Bob" },
  ];
  db.tokens = [];
  db.trials = [];
  browser.token = null;
  jest
    .mocked(getToken)
    .mockImplementation((async ({ raw }: { raw?: boolean }) =>
      browser.token
        ? raw
          ? `raw-${browser.token.sub}`
          : { ...browser.token }
        : null) as never);
});

describe("Add your email, the whole path", () => {
  it("still signed in two hours later: opens the link, confirms, done", async () => {
    signIn("ana-x");
    expect((await ask("ana@example.com")).status).toBe(200);
    const link = mailedLink("ana@example.com");

    signedInAgo("ana-x", 120); // the cookie lives on, the sign-in is old
    const res = await confirm(link);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "verified" });
    const ana = db.users.find((u) => u.id === "ana-x")!;
    expect(ana.email).toBe("ana@example.com");
    expect(db.trials).toEqual(["ana-x"]);
    expect(db.tokens).toEqual([]);
  });

  it("signed out: the link asks to sign in, nothing is spent, and after sign-in it confirms", async () => {
    signIn("ana-x");
    await ask("ana@example.com");
    const link = mailedLink("ana@example.com");

    browser.token = null; // the cookie is gone
    const refused = await confirm(link);
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ status: "signin_required" });
    expect(db.tokens).toHaveLength(1);

    signIn("ana-x"); // sign-in returns to the link
    const res = await confirm(link);
    expect(await res.json()).toMatchObject({ status: "verified" });
    expect(db.users.find((u) => u.id === "ana-x")!.email).toBe(
      "ana@example.com"
    );
  });

  it("revoked by 'sign out everywhere': refused, not spent, sign-in works, then it confirms", async () => {
    signIn("ana-x");
    await ask("ana@example.com");
    const link = mailedLink("ana@example.com");

    // The browser keeps its old cookie; the account moved to version 1.
    db.users.find((u) => u.id === "ana-x")!.sessionVersion = 1;
    const refused = await confirm(link);
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ status: "signin_required" });
    expect(db.tokens).toHaveLength(1);
    expect(db.users.find((u) => u.id === "ana-x")!.email).toBeNull();

    // The sign-in page shows its form for reauth=1 (see the page test), the
    // person signs in, and the link confirms under the new session.
    signIn("ana-x");
    expect(browser.token!.sessionVersion).toBe(1);
    expect(await (await confirm(link)).json()).toMatchObject({
      status: "verified",
    });
  });

  it("a deactivated account is refused and the link stays unspent", async () => {
    signIn("ana-x");
    await ask("ana@example.com");
    const link = mailedLink("ana@example.com");
    db.users.find((u) => u.id === "ana-x")!.isActive = false;
    const res = await confirm(link);
    expect(res.status).toBe(401);
    expect(db.tokens).toHaveLength(1);
    expect(db.users.find((u) => u.id === "ana-x")!.email).toBeNull();
  });

  it("signed in as a different account: told so, nothing spent, the right account then confirms", async () => {
    signIn("ana-x");
    await ask("ana@example.com");
    const link = mailedLink("ana@example.com");

    signIn("bob-x"); // the browser holds Bob's session
    const res = await confirm(link);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "other_account", trial: false });
    expect(db.tokens).toHaveLength(1);
    expect(db.users.find((u) => u.id === "bob-x")!.email).toBeNull();
    expect(db.users.find((u) => u.id === "ana-x")!.email).toBeNull();

    signIn("ana-x"); // "Switch account" → sign in as Ana → back to the link
    expect(await (await confirm(link)).json()).toMatchObject({
      status: "verified",
    });
  });

  it("a made-up link is not 'another account'", async () => {
    signIn("bob-x");
    const res = await confirm({ email: "x@example.com", token: "nonsense" });
    expect(await res.json()).toEqual({ status: "invalid", trial: false });
  });

  it("the request form with a sign-in older than 30 minutes asks to sign in again, then works", async () => {
    signIn("ana-x");
    signedInAgo("ana-x", 31);
    const refused = await ask("ana@example.com");
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({
      code: "RECENT_AUTHENTICATION_REQUIRED",
    });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(db.tokens).toEqual([]);

    signIn("ana-x"); // "Sign in again" returns to the form
    expect((await ask("ana@example.com")).status).toBe(200);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});
