import { getToken } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";

import { authSecret } from "@/lib/auth/auth-secret";
import { confirmAddedEmail } from "@/lib/email/add-email";
import { logger } from "@/lib/logger";
import { enforceRateLimits, ipRule } from "@/lib/security/rate-limit";

const LOG_SOURCE = "AddEmailConfirmAPI";

/**
 * Spends the link of "Add your email". The link only works in a browser signed
 * in as the account that asked: the token is bound to that account, so a link
 * opened by anyone else (a stranger who was mailed it, another account) is
 * `invalid`, and without a session the answer is `signin_required` and the
 * link is not spent.
 */
export async function POST(request: NextRequest) {
  const limited = await enforceRateLimits(
    [ipRule(request, "add-email-confirm:ip", 20, 60 * 60)],
    { route: request.nextUrl.pathname }
  );
  if (limited) return limited;
  const session = await getToken({ req: request, secret: authSecret() });
  if (!session?.sub) {
    return NextResponse.json({ status: "signin_required" }, { status: 401 });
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
      await confirmAddedEmail({ userId: session.sub, email, token })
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
