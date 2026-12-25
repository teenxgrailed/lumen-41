import { NextRequest, NextResponse } from "next/server";

import { authenticateAddEmailRequest } from "@/lib/auth/add-email-request-auth";
import { confirmAddedEmail } from "@/lib/email/add-email";
import { logger } from "@/lib/logger";
import { enforceRateLimits, ipRule } from "@/lib/security/rate-limit";

const LOG_SOURCE = "AddEmailConfirmAPI";

/**
 * Spends the link of "Add your email". The link only works in a browser signed
 * in as the account that asked: the token is bound to that account. Answers:
 * `verified`; `invalid` / `expired` for a dead link; `other_account` when the
 * link belongs to a different account than the signed-in one (nothing is
 * spent, the page offers to switch); `signin_required` only when the browser
 * is signed out, revoked or deactivated (nothing is spent; the page goes
 * through sign-in and back). No recent sign-in is asked for here: the request
 * was made from one, and the link is single-use and expires in 24 hours.
 */
export async function POST(request: NextRequest) {
  const limited = await enforceRateLimits(
    [ipRule(request, "add-email-confirm:ip", 20, 60 * 60)],
    { route: request.nextUrl.pathname }
  );
  if (limited) return limited;
  const auth = await authenticateAddEmailRequest(request, {
    requireRecentSignIn: false,
  });
  if (auth.response) {
    return NextResponse.json(
      { status: "signin_required" },
      { status: auth.response.status }
    );
  }
  const body = (await request.json().catch(() => null)) as {
    email?: unknown;
    token?: unknown;
  } | null;
  const email = typeof body?.email === "string" ? body.email : "";
  const token = typeof body?.token === "string" ? body.token : "";
  if (!email || !token) {
    return NextResponse.json({ status: "invalid" }, { status: 400 });
  }
  try {
    return NextResponse.json(
      await confirmAddedEmail({ userId: auth.userId, email, token })
    );
  } catch (error) {
    await logger.error(
      "Add-email confirmation failed",
      { error: error instanceof Error ? error.message : "Unknown error" },
      LOG_SOURCE
    );
    return NextResponse.json({ status: "error" }, { status: 500 });
  }
}
