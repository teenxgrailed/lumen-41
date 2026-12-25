import { NextRequest, NextResponse } from "next/server";

import { authenticateAddEmailRequest } from "@/lib/auth/add-email-request-auth";
import { requestAddEmail } from "@/lib/email/add-email";
import { parseTypedEmail } from "@/lib/email/typed-email";
import { logger } from "@/lib/logger";
import { publicRequestUrl } from "@/lib/public-url";
import {
  accountRule,
  enforceRateLimits,
  ipRule,
} from "@/lib/security/rate-limit";
import { normalizeTrialEmail } from "@/lib/trials/trial-service";

const LOG_SOURCE = "AddEmailRequestAPI";

/**
 * "Add your email" for an account that signed in without one. Body
 * `{ email }`; the session says who asks. Every well-formed address gets the
 * same `{ sent: true }`, whether it is new or already has an account, so the
 * page cannot be used to find out who has one. Only an account with no
 * address may use it (409 otherwise), on a current session that signed in
 * recently (403 RECENT_AUTHENTICATION_REQUIRED otherwise).
 */
export async function POST(request: NextRequest) {
  const auth = await authenticateAddEmailRequest(request);
  if (auth.response) return auth.response;
  const userId = auth.userId;
  const body = (await request.json().catch(() => null)) as {
    email?: unknown;
  } | null;
  const email = parseTypedEmail(body?.email);
  if (!email) {
    return NextResponse.json({ error: "invalid-email" }, { status: 400 });
  }
  /* Keyed on the address as the trial rules see it, so Gmail dots and +tags
     do not make one inbox look like many. */
  const address = normalizeTrialEmail(email);
  const limited = await enforceRateLimits(
    [
      ipRule(request, "add-email:ip", 10, 60 * 60),
      accountRule(userId, "add-email:account", 3, 60 * 60),
      // One mail a minute, matching the screen's countdown.
      accountRule(userId, "add-email:cooldown", 1, 60),
      /* One account mails one inbox 3 times a day. It is per asker on purpose:
         a limit on the address alone would let a stranger spend it and keep
         the person who owns the inbox from adding it for a day. */
      accountRule(`${userId}:${address}`, "add-email:pair", 3, 24 * 60 * 60),
      /* A ceiling for many accounts aimed at one inbox. Its own namespace:
         it never touches the sign-in, sign-up or password mails of that
         address, which have rules of their own. */
      accountRule(address, "add-email:target", 10, 24 * 60 * 60),
    ],
    { route: request.nextUrl.pathname, userId }
  );
  if (limited) return limited;

  try {
    const result = await requestAddEmail({
      userId,
      email,
      baseUrl: publicRequestUrl(request).origin,
    });
    if (result === "not_eligible") {
      return NextResponse.json(
        { sent: false, error: "email-already-set" },
        { status: 409 }
      );
    }
    return NextResponse.json({ sent: true });
  } catch (error) {
    await logger.error(
      "Add-email mail failed",
      { error: error instanceof Error ? error.message : "Unknown error" },
      LOG_SOURCE
    );
    return NextResponse.json(
      { error: "Could not send the email" },
      { status: 503 }
    );
  }
}
