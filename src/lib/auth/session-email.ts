import type { JWT } from "next-auth/jwt";

import { prisma } from "@/lib/prisma";

/**
 * The session keeps the address it was signed in with. An account that signed
 * in without one (X) and then added one through "Add your email" would show
 * "—" in Settings, and lose the password link, until its next sign-in. So a
 * token with no address looks the account up on each session read until it
 * finds one; once the token has an address this does nothing, and an account
 * that never gets one costs one primary-key read per session read.
 *
 * Read-only: it never changes an address, only copies the confirmed one.
 */
export async function pickUpAddedEmail(token: JWT): Promise<JWT> {
  if (token.email || !token.sub) return token;
  try {
    const user = await prisma.user.findUnique({
      where: { id: token.sub },
      select: { email: true },
    });
    return user?.email ? { ...token, email: user.email } : token;
  } catch {
    // A failed read is not a reason to end the session; try again next time.
    return token;
  }
}
