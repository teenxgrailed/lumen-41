import NextAuth from "next-auth";
import { NextRequest } from "next/server";

import { AGE_COOKIE, expireAgeCookie } from "@/lib/auth/age-confirmation";
import { getAuthOptions } from "@/lib/auth/auth-options";
import { classifyCredentialAttempt } from "@/lib/auth/credential-attempt";
import { credentialsEmail } from "@/lib/auth/credentials-email";
import { EMAIL_CODE_PROVIDER } from "@/lib/auth/email-code-service";
import { runWithAuthRequest } from "@/lib/auth/request-context";
import { signInSucceeded } from "@/lib/auth/sign-in-outcome";
import { newDate } from "@/lib/date-utils";
import {
  accountRule,
  clearCredentialFailures,
  enforceCredentialLock,
  enforceRateLimits,
  ipRule,
  recordCredentialFailure,
} from "@/lib/security/rate-limit";

declare module "next-auth" {
  interface Session {
    expiresAt?: number;
    /** True briefly after an email-code sign-in created the account. */
    newAccount?: boolean;
    user?: {
      id?: string;
      name?: string;
      email?: string;
      image?: string;
      role?: string;
    };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    expiresAt?: number;
    role?: string;
    /** User.sandboxKind at sign-in; the middleware locks sandbox sessions. */
    sandboxKind?: string;
    /** User.sessionVersion this token was issued under. */
    sessionVersion?: number;
    /** Epoch ms of the last database check of sessionVersion. */
    sessionVersionCheckedAt?: number;
    /** Epoch ms an email-code sign-in created this account (see session callback). */
    freshAccountAt?: number;
  }
}

interface AuthRouteContext {
  params: Promise<{
    nextauth: string[];
  }>;
}

type AuthHandler = ReturnType<typeof NextAuth>;

let handlerPromise: Promise<AuthHandler> | undefined;
let handlerBuiltAt = 0;

/* The handler is rebuilt every ten minutes so a sign-in provider configured in
   System Settings appears without a restart, and Apple's signed client secret
   (sign-in-providers.ts) never outlives its refresh. */
const HANDLER_MAX_AGE_MS = 10 * 60 * 1000;

async function getHandler(): Promise<AuthHandler> {
  const now = newDate().getTime();
  if (!handlerPromise || now - handlerBuiltAt > HANDLER_MAX_AGE_MS) {
    handlerBuiltAt = now;
    handlerPromise = getAuthOptions().then((options) => NextAuth(options));
  }

  try {
    return await handlerPromise;
  } catch (error) {
    handlerPromise = undefined;
    throw error;
  }
}

/**
 * The provider of a `/callback/<provider>` request, or null. Read from the
 * route segments, which are what NextAuth itself acts on, never from the URL
 * text: the two must agree on what a request is.
 */
async function callbackProvider(
  context: AuthRouteContext
): Promise<string | null> {
  const [action, provider] = (await context.params).nextauth ?? [];
  return action === "callback" ? (provider ?? null) : null;
}

/**
 * The age confirmation cookie, handed to the `signIn` callback through the
 * request context (request-context.ts) instead of being read back out of
 * Next's request store from inside NextAuth.
 */
function withAuthRequest<T>(
  request: NextRequest,
  callback: string | null,
  fn: () => Promise<T>
) {
  return runWithAuthRequest(
    {
      ageToken: request.cookies.get(AGE_COOKIE)?.value,
      isCallback: callback !== null,
    },
    fn
  );
}

/** An OAuth return that signed somebody in has used the age cookie up. */
function spendAgeCookie(
  request: NextRequest,
  callback: string | null,
  response: Response
) {
  if (!request.cookies.has(AGE_COOKIE)) return;
  if (callback === null) return;
  const succeeded = signInSucceeded({
    status: response.status,
    location: response.headers.get("location"),
    body: null,
  });
  if (succeeded) response.headers.append("set-cookie", expireAgeCookie());
}

export async function GET(request: NextRequest, context: AuthRouteContext) {
  const callback = await callbackProvider(context);
  return withAuthRequest(request, callback, async () => {
    const handler = await getHandler();
    const response = await handler(request, context);
    spendAgeCookie(request, callback, response);
    return response;
  });
}

export async function POST(request: NextRequest, context: AuthRouteContext) {
  const callback = await callbackProvider(context);
  return withAuthRequest(request, callback, () =>
    handlePost(request, context, callback)
  );
}

async function handlePost(
  request: NextRequest,
  context: AuthRouteContext,
  callback: string | null
) {
  const handler = await getHandler();
  if (callback === "credentials") {
    const email = await credentialsEmail(request);
    const locked = await enforceCredentialLock(email);
    if (locked) return locked;
    const limited = await enforceRateLimits(
      [
        ipRule(request, "credentials:ip", 20, 15 * 60),
        accountRule(email || "missing", "credentials:account", 5, 15 * 60),
      ],
      { route: request.nextUrl.pathname }
    );
    if (limited) return limited;
    const response = await handler(request, context);
    const location = response.headers.get("location") ?? "";
    const body = response.headers
      .get("content-type")
      ?.includes("application/json")
      ? await response.clone().text()
      : "";
    const verdict = classifyCredentialAttempt(response.status, location, body);
    if (verdict === "failed") {
      await recordCredentialFailure(email);
    } else if (verdict === "succeeded") {
      await clearCredentialFailures(email);
    }
    return response;
  }
  if (callback === EMAIL_CODE_PROVIDER) {
    /* Six digits are guessable, so the per-address cap is the tight one; the
       code itself also dies after five wrong tries (email-code.ts). */
    const email = await credentialsEmail(request);
    const limited = await enforceRateLimits(
      [
        ipRule(request, "emailcode-verify:ip", 20, 15 * 60),
        accountRule(
          email || "missing",
          "emailcode-verify:account",
          10,
          15 * 60
        ),
      ],
      { route: request.nextUrl.pathname }
    );
    if (limited) return limited;
    return handler(request, context);
  }
  return handler(request, context);
}
