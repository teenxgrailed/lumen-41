import { NextRequest, NextResponse } from "next/server";

import { getToken } from "next-auth/jwt";

import { authSecret } from "@/lib/auth/auth-secret";
import { sessionStateAllows } from "@/lib/auth/session-version";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "PublicSessionAPI";

/**
 * GET /api/public-session — lets the landing page on needt.app show "you are
 * signed in". The answer is deliberately tiny: whether there is a session, one
 * letter and the avatar. Never the email, the id or the name.
 *
 * needt.app and use.needt.app are same-site, so the SameSite=Lax session cookie
 * travels with `credentials: "include"`; CORS below decides who may read the
 * answer. The cookie is only read (`getToken`): no jwt callback runs, so a
 * landing visit never creates, renews or rotates a session.
 */

const LANDING_ORIGINS = new Set(["https://needt.app", "https://www.needt.app"]);
const FALLBACK_INITIAL = "N";

function responseHeaders(origin: string | null): Record<string, string> {
  return {
    "Cache-Control": "private, no-store",
    Vary: "Origin",
    ...(origin
      ? {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Credentials": "true",
        }
      : {}),
  };
}

function initialOf(name: string | null, email: string | null): string {
  const [first] = Array.from(name?.trim() || email?.trim() || "");
  return first?.toUpperCase() ?? FALLBACK_INITIAL;
}

/** Provider photos are https URLs; Microsoft's arrives as a data: URI. */
function publicImage(image: string | null): string | null {
  return image && /^(https:\/\/|data:image\/)/.test(image) ? image : null;
}

export async function GET(request: NextRequest) {
  const requestOrigin = request.headers.get("origin");
  const origin =
    requestOrigin && LANDING_ORIGINS.has(requestOrigin) ? requestOrigin : null;
  // A browser on another site is refused before the cookie is even read.
  if (requestOrigin && !origin) {
    return NextResponse.json(
      { error: "origin_not_allowed" },
      { status: 403, headers: responseHeaders(null) }
    );
  }

  const answer = (body: unknown, status = 200) =>
    NextResponse.json(body, { status, headers: responseHeaders(origin) });

  try {
    const token = await getToken({ req: request, secret: authSecret() });
    if (!token?.sub) return answer({ signedIn: false });

    const user = await prisma.user.findUnique({
      where: { id: token.sub },
      select: {
        email: true,
        image: true,
        isActive: true,
        name: true,
        sessionVersion: true,
      },
    });
    // Deleted, deactivated or "signed out everywhere" is signed out.
    if (!user || !sessionStateAllows(user, token)) {
      return answer({ signedIn: false });
    }
    return answer({
      signedIn: true,
      initial: initialOf(user.name, user.email),
      image: publicImage(user.image),
    });
  } catch (error) {
    logger.error(
      "Failed to read the public session",
      { error: error instanceof Error ? error.message : "Unknown error" },
      LOG_SOURCE
    );
    return answer({ error: "unavailable" }, 500);
  }
}
