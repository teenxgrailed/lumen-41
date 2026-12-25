import { getToken } from "next-auth/jwt";
import type { NextRequest } from "next/server";

import { authSecret } from "@/lib/auth/auth-secret";
import { isApiSessionCurrent } from "@/lib/auth/session-version";
import { prisma } from "@/lib/prisma";

/**
 * Whose session this browser holds, seen from the account `email` names:
 * "same" is that account's live (not revoked) session, "other" another
 * account's, "none" no session. A failed check counts as "other": neither
 * trusted as the owner nor sent into anybody's screens.
 */
export async function browserAccount(
  request: NextRequest,
  email: string
): Promise<"same" | "other" | "none"> {
  try {
    const token = await getToken({ req: request, secret: authSecret() });
    if (!token?.sub || !(await isApiSessionCurrent(token))) return "none";
    const owner = await prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      select: { id: true },
    });
    return owner?.id === token.sub ? "same" : "other";
  } catch {
    return "other";
  }
}

/**
 * The browser that signed up: it still carries a session of the very account
 * `email` names. Anything else, a fresh browser or another device, is not
 * known to have chosen that account's password (see unproven-password.ts).
 */
export async function isSigningUpSession(
  request: NextRequest,
  email: string
): Promise<boolean> {
  return (await browserAccount(request, email)) === "same";
}
