import { NextRequest, NextResponse } from "next/server";

import type { z } from "zod";

import type { authenticateRequest } from "@/lib/auth/api-auth";
import { logger } from "@/lib/logger";
import {
  accountRule,
  enforceRateLimits,
  ipRule,
} from "@/lib/security/rate-limit";

import { DayFocusError } from "./rules";
import { type FocusActor, assertDayFocusOn } from "./service";

type Auth = Awaited<ReturnType<typeof authenticateRequest>>;

/** Authenticates, applies the rate limits, checks the `day_focus` flag. */
export async function authorizeFocus(
  request: NextRequest,
  route: string,
  auth: Auth
): Promise<{ userId: string; actor: FocusActor } | { response: NextResponse }> {
  if ("response" in auth && auth.response) return { response: auth.response };
  const userId = auth.userId as string;
  const limited = await enforceRateLimits(
    [
      ipRule(request, `${route}:ip`, 120, 60),
      accountRule(userId, `${route}:account`, 60, 60),
    ],
    { route: `/api/${route}`, userId }
  );
  if (limited) return { response: limited };
  try {
    await assertDayFocusOn(userId);
  } catch (error) {
    return { response: failure(error, route) };
  }
  return { userId, actor: "person" };
}

export function failure(error: unknown, logSource: string): NextResponse {
  if (error instanceof DayFocusError) {
    return NextResponse.json(
      { error: error.code, message: error.message, ...error.details },
      { status: error.status }
    );
  }
  logger.error(
    "Day focus request failed",
    { error: error instanceof Error ? error.message : String(error) },
    logSource
  );
  return NextResponse.json({ error: "internal" }, { status: 500 });
}

export async function parseFocusBody<S extends z.ZodTypeAny>(
  request: NextRequest,
  schema: S
): Promise<z.infer<S>> {
  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const tooMany = parsed.error.issues.some((i) =>
      i.message.startsWith("At most")
    );
    throw new DayFocusError(
      tooMany ? "too_many" : "invalid_input",
      400,
      parsed.error.issues.map((issue) => issue.message).join("; ")
    );
  }
  return parsed.data;
}
