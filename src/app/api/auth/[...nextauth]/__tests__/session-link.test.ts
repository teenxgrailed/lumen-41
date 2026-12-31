/**
 * Which browser session a provider sign-in continues in. The real route
 * handler and the real NextAuth run here, against a local identity provider
 * and an in-memory adapter.
 */
import { decode, encode } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";

import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { AGE_COOKIE, issueAgeToken } from "@/lib/auth/age-confirmation";
import { newDate } from "@/lib/date-utils";
import {
  enforceCredentialLock,
  enforceRateLimits,
} from "@/lib/security/rate-limit";

import { GET, POST } from "../route";

const SECRET = "session-link-test-secret";
const ORIGIN = "http://localhost:3000";
const SESSION_COOKIE = "next-auth.session-token";

interface Row {
  id: string;
  email: string | null;
  emailVerified: Date | null;
  isActive: boolean;
  sessionVersion: number;
}

const mockUsers = new Map<string, Row>();
const mockLinks = new Map<string, string>();
const mockJar = new Map<string, string>();

jest.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [...mockJar].map(([name, value]) => ({ name, value })),
    get: (name: string) =>
      mockJar.has(name) ? { name, value: mockJar.get(name) } : undefined,
  }),
  headers: async () => new Headers({ host: "localhost:3000" }),
}));
jest.mock("@auth/prisma-adapter", () => ({
  PrismaAdapter: () => ({
    getUser: async (id: string) => mockUsers.get(id) ?? null,
    getUserByEmail: async () => null,
    getUserByAccount: async (key: { providerAccountId: string }) =>
      mockUsers.get(mockLinks.get(key.providerAccountId) ?? "") ?? null,
    createUser: async (data: { email: string | null }) => {
      const row: Row = {
        id: `new-${mockUsers.size}`,
        email: data.email,
        emailVerified: null,
        isActive: true,
        sessionVersion: 0,
      };
      mockUsers.set(row.id, row);
      return row;
    },
    linkAccount: async (link: { providerAccountId: string; userId: string }) =>
      void mockLinks.set(link.providerAccountId, link.userId),
  }),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: jest.fn(
        async ({ where }: { where: { id: string } }) =>
          mockUsers.get(where.id) ?? null
      ),
      findFirst: jest.fn(async () => null),
      findMany: jest.fn(async () => []),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    account: {
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: {
            provider_providerAccountId: { providerAccountId: string };
          };
        }) =>
          mockLinks.has(where.provider_providerAccountId.providerAccountId)
            ? { id: "link" }
            : null
      ),
    },
    systemSettings: { findFirst: jest.fn(async () => null) },
  },
}));
jest.mock("@/lib/security/rate-limit", () => ({
  ...jest.requireActual("@/lib/security/rate-limit"),
  enforceRateLimits: jest.fn(async () => null),
  enforceCredentialLock: jest.fn(async () => null),
  recordCredentialFailure: jest.fn(),
  clearCredentialFailures: jest.fn(),
}));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("@/lib/auth/new-account-defaults", () => ({
  ensureNewAccountDefaults: jest.fn(),
}));
jest.mock("@/lib/activation-events", () => ({ recordActivation: jest.fn() }));
jest.mock("@/lib/attribution-server", () => ({ requestUtm: jest.fn() }));
jest.mock("@/lib/umami-server", () => ({
  sendUmamiSignupCompleted: jest.fn(),
}));
jest.mock("@/lib/trials/trial-service", () => ({
  markEmailVerifiedAndStartTrial: jest.fn(),
}));

let provider: Server;
const savedEnv = { ...process.env };

beforeAll(async () => {
  provider = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify(
        request.url?.startsWith("/token")
          ? { access_token: "at", token_type: "Bearer" }
          : {
              sub: "provider-person",
              name: "Someone",
              email: "someone@gmail.com",
              email_verified: true,
            }
      )
    );
  });
  await new Promise<void>((done) => provider.listen(0, "127.0.0.1", done));
  const { port } = provider.address() as AddressInfo;
  process.env.NEEDT_E2E_OAUTH_URL = `http://127.0.0.1:${port}`;
  process.env.NEEDT_SIGNUPS_OPEN = "1";
  process.env.NEXTAUTH_SECRET = SECRET;
  process.env.RATE_LIMIT_HASH_SECRET = SECRET;
  process.env.NEXTAUTH_URL = ORIGIN;
});

afterAll(async () => {
  process.env = savedEnv;
  await new Promise((done) => provider.close(done));
});

beforeEach(() => {
  mockUsers.clear();
  mockLinks.clear();
  mockJar.clear();
});

function keepCookies(response: Response) {
  for (const cookie of response.headers.getSetCookie()) {
    const [pair] = cookie.split(";");
    const at = pair.indexOf("=");
    const value = decodeURIComponent(pair.slice(at + 1));
    if (value) mockJar.set(pair.slice(0, at), value);
    else mockJar.delete(pair.slice(0, at));
  }
  return response;
}

const context = (...nextauth: string[]) => ({
  params: Promise.resolve({ nextauth }),
});

/** Signs in with the provider in the current browser; who the session is for. */
async function signInWithProvider(path = "/api/auth/callback/google") {
  const csrf = keepCookies(
    await GET(new NextRequest(`${ORIGIN}/api/auth/csrf`), context("csrf"))
  );
  const { csrfToken } = (await csrf.json()) as { csrfToken: string };
  const start = keepCookies(
    await POST(
      new NextRequest(`${ORIGIN}/api/auth/signin/google`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ csrfToken, callbackUrl: ORIGIN }),
      }),
      context("signin", "google")
    )
  );
  const state = new URL(start.headers.get("location")!).searchParams.get(
    "state"
  );
  const url = `${ORIGIN}${path}?code=c&state=${state}`;
  const cookie = `${AGE_COOKIE}=${issueAgeToken(newDate().getTime())}`;
  const back = await GET(
    new NextRequest(url, { headers: { cookie } }),
    context("callback", "google")
  );
  // Every sign-in here ends signed in; who as is the question.
  expect(back.headers.get("location")).not.toContain("error=");
  keepCookies(back);
  const token = await decode({
    token: mockJar.get(SESSION_COOKIE),
    secret: SECRET,
  });
  return token?.sub;
}

async function givenSession(row: Partial<Row>, sessionVersion: number) {
  mockUsers.set("owner", {
    id: "owner",
    email: "owner@example.com",
    emailVerified: new Date("2026-12-01T00:00:00Z"),
    isActive: true,
    sessionVersion: 0,
    ...row,
  });
  mockJar.set(
    SESSION_COOKIE,
    await encode({ token: { sub: "owner", sessionVersion }, secret: SECRET })
  );
}

describe("a provider sign-in in a browser that already has a session", () => {
  it("continues in a current session", async () => {
    await givenSession({ sessionVersion: 3 }, 3);
    expect(await signInWithProvider()).toBe("owner");
    expect(mockLinks.get("provider-person")).toBe("owner");
  });

  it("starts fresh when the session is no longer current", async () => {
    await givenSession({ sessionVersion: 4 }, 3);
    expect(await signInWithProvider()).not.toBe("owner");
    expect(mockLinks.get("provider-person")).not.toBe("owner");
  });

  it("starts fresh when the account is not active", async () => {
    await givenSession({ isActive: false }, 0);
    expect(await signInWithProvider()).not.toBe("owner");
    expect(mockLinks.get("provider-person")).not.toBe("owner");
  });

  it("starts fresh when the address is not confirmed yet", async () => {
    await givenSession({ emailVerified: null }, 0);
    expect(await signInWithProvider()).not.toBe("owner");
    expect(mockLinks.get("provider-person")).not.toBe("owner");
  });

  it("continues when the account has no address", async () => {
    await givenSession({ email: null, emailVerified: null }, 0);
    expect(await signInWithProvider()).toBe("owner");
  });

  it("goes by the route segments, as NextAuth does", async () => {
    await givenSession({ sessionVersion: 4 }, 3);
    expect(await signInWithProvider("/")).not.toBe("owner");
    expect(mockLinks.get("provider-person")).not.toBe("owner");
  });
});

describe("sign-in limits go by the route segments", () => {
  const post = (provider: string) =>
    POST(
      new NextRequest(`${ORIGIN}/`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ email: "owner@example.com" }),
      }),
      context("callback", provider)
    );
  const refused = () => NextResponse.json({}, { status: 429 });

  it("for the password lock", async () => {
    jest.mocked(enforceCredentialLock).mockResolvedValueOnce(refused());
    expect((await post("credentials")).status).toBe(429);
  });

  it.each(["credentials", "email-code", "google-onetap"])(
    "for the attempts of %s",
    async (provider) => {
      jest.mocked(enforceRateLimits).mockResolvedValueOnce(refused());
      expect((await post(provider)).status).toBe(429);
    }
  );
});
