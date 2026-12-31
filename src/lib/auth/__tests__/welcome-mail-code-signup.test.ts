/**
 * The "Welcome" mail for an account made with a mailed code: behind a flag
 * that is off, once per account, never to an existing account signing in,
 * never twice when the password path's confirm link is used as well.
 */
import { Prisma } from "@prisma/client";

import { checkEmailCode, consumeEmailCode } from "@/lib/auth/email-code";
import { authorizeEmailCode } from "@/lib/auth/email-code-service";
import { EmailService } from "@/lib/email/email-service";
import {
  confirmEmailVerification,
  sendEmailVerification,
} from "@/lib/email/email-verification";
import { getWelcomeTemplate } from "@/lib/email/templates/notifications";
import { isFeatureEnabled } from "@/lib/feature-flags";
import {
  KNOWN_FEATURE_FLAGS,
  WELCOME_EMAIL_CODE_SIGNUP,
} from "@/lib/feature-flags-keys";

interface Row {
  id: string;
  email: string;
  name: string;
  role: string;
  isActive: boolean;
  sandboxKind: null;
  emailVerified: Date | null;
  accounts: { provider: string; id_token: string | null }[];
}

/** One store both sign-up paths read and write. */
const db: { users: Row[]; tokens: Set<string>; createFails: boolean } = {
  users: [],
  tokens: new Set(),
  createFails: false,
};
const byId = (id: string) => db.users.find((u) => u.id === id) ?? null;

jest.mock("@/lib/prisma", () => {
  const byEmail = (email: string) =>
    db.users.find((u) => u.email === email) ?? null;
  return {
    prisma: {
      user: {
        findFirst: jest.fn(async ({ where }) => byEmail(where.email.equals)),
        findUnique: jest.fn(async ({ where }) =>
          where.id ? byId(where.id) : byEmail(where.email)
        ),
        create: jest.fn(async ({ data }) => {
          if (db.createFails) {
            throw new Prisma.PrismaClientKnownRequestError("dup", {
              code: "P2002",
              clientVersion: "x",
            });
          }
          const row: Row = {
            id: `u${db.users.length + 1}`,
            email: data.email,
            name: data.name,
            role: "user",
            isActive: true,
            sandboxKind: null,
            emailVerified: data.emailVerified,
            accounts: [],
          };
          db.users.push(row);
          return row;
        }),
        update: jest.fn(async () => ({})),
      },
      verificationToken: {
        create: jest.fn(async ({ data }) => db.tokens.add(data.identifier)),
        deleteMany: jest.fn(),
      },
    },
  };
});
jest.mock("@/lib/trials/trial-service", () => ({
  markEmailVerifiedAndStartTrial: jest.fn(async ({ userId, now }) => {
    byId(userId)!.emailVerified = now;
    return { user: byId(userId), trial: { id: "trial1" } };
  }),
  startTrialWithOutcome: jest.fn(async () => ({
    grant: { id: "trial1" },
    created: false,
  })),
  runTrialTransaction: jest.fn(async (run) =>
    run({
      verificationToken: {
        findUnique: async ({ where }: never) => {
          const { identifier } = (
            where as { identifier_token: { identifier: string } }
          ).identifier_token;
          return db.tokens.has(identifier)
            ? { expires: new Date("2100-01-01T00:00:00Z") }
            : null;
        },
        deleteMany: async ({ where }: { where: { identifier: string } }) =>
          db.tokens.delete(where.identifier),
      },
      user: {
        findUnique: async ({ where }: { where: { email: string } }) =>
          db.users.find((u) => u.email === where.email) ?? null,
        update: async () => ({}),
      },
    })
  ),
}));
jest.mock("@/lib/auth/email-code", () => ({
  ...jest.requireActual("@/lib/auth/email-code"),
  checkEmailCode: jest.fn(),
  consumeEmailCode: jest.fn(),
}));
jest.mock("@/lib/auth/email-code-lock", () => ({
  isEmailCodeLocked: jest.fn(async () => false),
  recordWrongEmailCode: jest.fn(),
}));
jest.mock("@/lib/auth/signups", () => ({
  areSignupsOpen: jest.fn(async () => true),
}));
jest.mock("@/lib/auth/public-signup", () => ({
  isPublicSignupEnabled: jest.fn(async () => true),
}));
jest.mock("@/lib/auth/unproven-password", () => ({
  ...jest.requireActual("@/lib/auth/unproven-password"),
  claimUnconfirmedAccountByProvider: jest.fn(),
}));
jest.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: jest.fn() }));
jest.mock("@/lib/email/email-service", () => ({
  EmailService: { sendEmail: jest.fn(async () => ({ jobId: "j1" })) },
}));
jest.mock("@/lib/activation-events", () => ({ recordActivation: jest.fn() }));
jest.mock("@/lib/attribution-server", () => ({
  requestUtm: jest.fn(async () => ({})),
}));
jest.mock("@/lib/umami-server", () => ({
  sendUmamiSignupCompleted: jest.fn(),
  sendUmamiTrialStarted: jest.fn(),
}));
jest.mock("@/services/connectors/auth", () => ({
  revokeConnectorTokens: jest.fn(),
}));
jest.mock("@/services/connectors/personal-tokens", () => ({
  revokeNamedPersonalTokens: jest.fn(),
}));
jest.mock("@/lib/auth/revoke-delegated-tokens", () => ({
  revokeDelegatedTokens: jest.fn(() => []),
}));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const EMAIL = "person@example.com";
const BASE = "https://use.example.test";
const WELCOME = getWelcomeTemplate({
  name: "person",
  appUrl: BASE,
  trialStarted: true,
});

const signIn = () =>
  authorizeEmailCode({ email: EMAIL, code: "123456", ageConfirmed: true });
const welcomes = () =>
  jest
    .mocked(EmailService.sendEmail)
    .mock.calls.map((c) => c[0])
    .filter((m) => m.subject === WELCOME.subject);

const account = (over: Partial<Row> = {}): Row => ({
  id: "old1",
  email: EMAIL,
  name: "person",
  role: "user",
  isActive: true,
  sandboxKind: null,
  emailVerified: new Date("2026-11-01T00:00:00Z"),
  accounts: [],
  ...over,
});

const appUrl = process.env.NEXT_PUBLIC_APP_URL;
beforeAll(() => {
  process.env.NEXT_PUBLIC_APP_URL = BASE;
});
afterAll(() => {
  process.env.NEXT_PUBLIC_APP_URL = appUrl;
});
beforeEach(() => {
  jest.clearAllMocks();
  db.users = [];
  db.tokens = new Set();
  db.createFails = false;
  jest.mocked(isFeatureEnabled).mockResolvedValue(true);
  jest
    .mocked(checkEmailCode)
    .mockResolvedValue({ status: "ok", id: "c1" } as never);
  jest.mocked(consumeEmailCode).mockResolvedValue(true);
});

it("sends the password sign-up's welcome mail to a new account", async () => {
  await signIn();
  expect(welcomes()).toEqual([{ to: EMAIL, ...WELCOME }]);
  expect(isFeatureEnabled).toHaveBeenCalledWith(
    WELCOME_EMAIL_CODE_SIGNUP,
    "u1"
  );
  expect(KNOWN_FEATURE_FLAGS[WELCOME_EMAIL_CODE_SIGNUP]).toContain(
    "off until the owner turns it on"
  );
});

it("sends nothing while the flag is off", async () => {
  jest.mocked(isFeatureEnabled).mockResolvedValue(false);
  await expect(signIn()).resolves.toMatchObject({ isNew: true });
  expect(welcomes()).toEqual([]);
});

it("sends it once: signing in again with a code adds nothing", async () => {
  await signIn();
  await signIn();
  expect(welcomes()).toHaveLength(1);
});

it.each([
  ["confirmed", account()],
  ["unconfirmed", account({ emailVerified: null })],
  [
    "password, never confirmed",
    account({
      emailVerified: null,
      accounts: [{ provider: "credentials", id_token: "hash" }],
    }),
  ],
])("sends nothing to an existing account (%s)", async (_name, row) => {
  db.users = [row];
  await expect(signIn()).resolves.toMatchObject({ isNew: false });
  expect(welcomes()).toEqual([]);
});

it("sends nothing to whoever lost a create race", async () => {
  db.createFails = true;
  const { prisma } = jest.requireMock("@/lib/prisma");
  prisma.user.findFirst
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(account());
  await expect(signIn()).resolves.toMatchObject({ isNew: false });
  expect(welcomes()).toEqual([]);
});

it("a code account gets no confirm link, so no second welcome", async () => {
  await signIn();
  await expect(
    sendEmailVerification({ userId: "u1", baseUrl: BASE })
  ).resolves.toEqual({ sent: false });
  expect(welcomes()).toHaveLength(1);
});

it("password sign-up, then a code, then the confirm link: one welcome", async () => {
  db.users = [
    account({
      emailVerified: null,
      accounts: [{ provider: "credentials", id_token: "hash" }],
    }),
  ];
  await sendEmailVerification({ userId: "old1", baseUrl: BASE });
  await signIn();
  await confirmEmailVerification({ email: EMAIL, token: "t" });
  await confirmEmailVerification({ email: EMAIL, token: "t" });
  expect(welcomes()).toHaveLength(1);
});

it("a welcome mail that fails does not fail the sign-up", async () => {
  jest.mocked(EmailService.sendEmail).mockRejectedValueOnce(new Error("down"));
  await expect(signIn()).resolves.toMatchObject({ isNew: true });
});

it("a flag read that fails does not fail the sign-up", async () => {
  jest.mocked(isFeatureEnabled).mockRejectedValue(new Error("db"));
  await expect(signIn()).resolves.toMatchObject({ isNew: true });
  expect(welcomes()).toEqual([]);
});
