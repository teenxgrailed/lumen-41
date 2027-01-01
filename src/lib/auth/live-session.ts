import { getToken } from "next-auth/jwt";
import type { NextRequest } from "next/server";

import { authSecret } from "@/lib/auth/auth-secret";
import { prisma } from "@/lib/prisma";

/**
 * The version of the session a request came with. Read from the cookie, not from
 * the database: a session that has just ended must not open a connection that
 * counts as a new one.
 */
export async function requestSessionVersion(
  request: NextRequest
): Promise<number> {
  const token = await getToken({ req: request, secret: authSecret() });
  return typeof token?.sessionVersion === "number" ? token.sessionVersion : 0;
}

/**
 * For a connection that stays open after the request that authorised it (live
 * editing): throws once the session it was opened from has ended, by a password
 * reset, "sign out of all devices" or a disabled account. `sessionVersion` is
 * the one of that session; see session-version.ts. Null is a connection the
 * server opened itself for a bearer token, for one short edit.
 */
export async function assertSessionStillLive(
  userId: string,
  sessionVersion: number | null
): Promise<void> {
  if (sessionVersion === null) return;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { isActive: true, sessionVersion: true },
  });
  if (!user?.isActive || user.sessionVersion !== sessionVersion) {
    throw new Error("The session this connection was opened from has ended");
  }
}
