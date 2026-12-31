import { type JWT, type JWTDecodeParams, decode } from "next-auth/jwt";

import { currentAuthRequest } from "@/lib/auth/request-context";
import { sessionStateAllows } from "@/lib/auth/session-version";
import { prisma } from "@/lib/prisma";

/**
 * Whether a provider sign-in continues in the browser's session. The session
 * follows the same rules as everywhere else (session-version.ts): it is
 * current and the account is active. The account's address is also confirmed,
 * or the account has none (an X sign-in); see unproven-password.ts.
 *
 * Read from the database each time, not from the 60-second cache.
 */
async function mayAddProvider(token: JWT): Promise<boolean> {
  if (!token.sub) return false;
  const user = await prisma.user.findUnique({
    where: { id: token.sub },
    select: {
      isActive: true,
      sessionVersion: true,
      email: true,
      emailVerified: true,
    },
  });
  return Boolean(
    user &&
      sessionStateAllows(user, token) &&
      (!user.email || user.emailVerified)
  );
}

/**
 * NextAuth's `jwt.decode`. During a provider callback, any other session reads
 * as no session and the sign-in goes on as it would in a fresh browser. Everywhere else, and for NextAuth's own state and
 * PKCE cookies (they name no person), it is the default decode. A failed
 * database read throws, which NextAuth also treats as no session.
 */
export async function decodeAuthToken(
  params: JWTDecodeParams
): Promise<JWT | null> {
  const token = await decode(params);
  if (!token?.sub || !currentAuthRequest()?.isCallback) return token;
  return (await mayAddProvider(token)) ? token : null;
}
