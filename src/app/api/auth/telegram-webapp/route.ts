import { encode } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";

import { findActiveLink } from "@/services/channels/links";
import { telegramConfig } from "@/services/channels/telegram/config";

import { SESSION_MAX_AGE_SECONDS } from "@/lib/auth/auth-options";
import { authSecret } from "@/lib/auth/auth-secret";
import { sessionCookieName } from "@/lib/auth/desktop-handoff";
import { issueSessionVersion } from "@/lib/auth/session-version";
import { verifyTelegramInitData } from "@/lib/auth/telegram-webapp";
import { TELEGRAM_WEBAPP_HEADER } from "@/lib/auth/telegram-webapp-shape";
import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { publicRequestUrl } from "@/lib/public-url";
import { enforceRateLimits, ipRule } from "@/lib/security/rate-limit";

const LOG_SOURCE = "TelegramWebAppAuthAPI";

const NO_STORE = { "Cache-Control": "no-store" };

const refused = () =>
  NextResponse.json(
    { error: "Sign in to Needt." },
    { status: 401, headers: NO_STORE }
  );

/**
 * POST /api/auth/telegram-webapp { initData }
 * Called by /auth/telegram, the page the bot's menu button opens inside
 * Telegram. A valid initData (signed with the bot token, at most a day old)
 * proves the Telegram account; the session is for the Needt account that chat
 * is linked to. No link, a bad signature or a blocked account: the same 401,
 * and the page sends the person to the normal sign-in.
 */
export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (
    request.headers.get(TELEGRAM_WEBAPP_HEADER) !== "1" ||
    !origin ||
    origin !== publicRequestUrl(request).origin
  ) {
    return NextResponse.json(
      { error: "Forbidden" },
      { status: 403, headers: NO_STORE }
    );
  }
  const limited = await enforceRateLimits(
    [ipRule(request, "telegram-webapp-auth:ip", 20, 10 * 60)],
    { route: request.nextUrl.pathname }
  );
  if (limited) return limited;

  const config = telegramConfig();
  const body = (await request.json().catch(() => null)) as {
    initData?: unknown;
  } | null;
  const verified =
    config && typeof body?.initData === "string"
      ? verifyTelegramInitData(body.initData, config.token, newDate().getTime())
      : null;
  if (!verified) return refused();

  // A private chat's id is the Telegram user's id.
  const link = await findActiveLink("telegram", verified.telegramUserId);
  const user = link
    ? await prisma.user.findUnique({
        where: { id: link.userId },
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
          role: true,
          sandboxKind: true,
          isActive: true,
        },
      })
    : null;
  if (!user || user.isActive === false) return refused();

  // Same claims as the NextAuth jwt callback and the desktop hand-off.
  const token = await issueSessionVersion(
    {
      sub: user.id,
      name: user.name,
      email: user.email,
      picture: user.image,
      role: user.sandboxKind ? "user" : user.role,
      ...(user.sandboxKind ? { sandboxKind: user.sandboxKind } : {}),
      provider: "telegram",
    },
    user.id
  );
  const jwt = await encode({
    token,
    secret: authSecret(),
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  const response = NextResponse.json(
    { ok: true, next: "/today" },
    { headers: NO_STORE }
  );
  const name = sessionCookieName();
  response.cookies.set(name, jwt, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: name.startsWith("__Secure-"),
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  logger.info("Telegram session issued", { userId: user.id }, LOG_SOURCE);
  return response;
}
