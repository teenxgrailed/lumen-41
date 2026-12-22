import { getToken } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";

import { authSecret } from "@/lib/auth/auth-secret";
import { requestAddEmail } from "@/lib/email/add-email";
import { parseTypedEmail } from "@/lib/email/typed-email";
import { logger } from "@/lib/logger";
import { publicRequestUrl } from "@/lib/public-url";
import {
  accountRule,
  enforceRateLimits,
  ipRule,
} from "@/lib/security/rate-limit";

const LOG_SOURCE = "AddEmailRequestAPI";

/**
 * "Add your email" for an account that signed in without one. Body
 * `{ email }`; the session says who asks. Every well-formed address gets the
 * same `{ sent: true }`, whether it is new or already has an account, so the
 * page cannot be used to find out who has one. Only an account with no
 * address may use it (409 otherwise).
 */
export async function POST(request: NextRequest) {
  const token = await getToken({ req: request, secret: authSecret() });
  if (!token?.sub) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = (await request.json().catch(() => null)) as {
    email?: unknown;
  } | null;
  const email = parseTypedEmail(body?.email);
  if (!email) {
    return NextResponse.json({ error: "invalid-email" }, { status: 400 });
  }
  const limited = await enforceRateLimits(
    [
      ipRule(request, "add-email:ip", 10, 60 * 60),
      accountRule(token.sub, "add-email:account", 3, 60 * 60),
      // One mail a minute, matching the screen's countdown.
      accountRule(token.sub, "add-email:cooldown", 1, 60),
      // A typed address is not mailed more than 3 times a day, whoever asks.
      accountRule(email, "add-email:target", 3, 24 * 60 * 60),
    ],
    { route: request.nextUrl.pathname }
  );
  if (limited) return limited;

  try {
    const result = await requestAddEmail({
      userId: token.sub,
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
