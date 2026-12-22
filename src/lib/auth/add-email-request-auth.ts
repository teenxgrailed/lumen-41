import { NextRequest, NextResponse } from "next/server";

import { authenticateAccountRequest } from "@/lib/auth/account-request-auth";
import { addMinutes, newDate } from "@/lib/date-utils";

/**
 * How recently the person must have signed in to add an address to their
 * account. A stolen session cookie is the threat: an address that is confirmed
 * becomes a way to sign in by mail code, so attaching one is as sensitive as
 * deleting the account. A person who has just signed in with X is well inside
 * it, so the step costs them nothing; a link opened a day later asks for a
 * fresh sign-in first, and the sign-in returns to the link.
 */
export const ADD_EMAIL_RECENT_AUTH_MINUTES = 30;

export type AddEmailAuth =
  | { userId: string; response?: undefined }
  | { response: NextResponse; userId?: undefined };

/**
 * The session check of both add-email routes: a current session (not revoked
 * by "sign out everywhere"), an active account, and a recent sign-in. It is
 * the account routes' own check, with the one exception that an account that
 * has no address at all is not held at the "confirm your email" gate (it is
 * the very account this step serves).
 */
export async function authenticateAddEmailRequest(
  request: NextRequest,
  now: Date = newDate()
): Promise<AddEmailAuth> {
  const auth = await authenticateAccountRequest(request, {
    allowWithoutEmail: true,
  });
  if (auth.response) return { response: auth.response };
  if (!auth.user.isActive) {
    return {
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  const signedInAt = auth.user.lastAuthenticatedAt;
  if (
    !signedInAt ||
    addMinutes(signedInAt, ADD_EMAIL_RECENT_AUTH_MINUTES) <= now
  ) {
    return {
      response: NextResponse.json(
        {
          error: "Recent authentication required",
          code: "RECENT_AUTHENTICATION_REQUIRED",
        },
        { status: 403 }
      ),
    };
  }
  return { userId: auth.user.id };
}
