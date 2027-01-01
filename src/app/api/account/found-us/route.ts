import { NextRequest, NextResponse } from "next/server";

import { recordFoundUs, shouldAskFoundUs } from "@/services/account/found-us";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { foundUsRequestSchema } from "@/lib/found-us";
import { logger } from "@/lib/logger";

const LOG_SOURCE = "FoundUsAPI";

function failed(error: unknown) {
  logger.error(
    "Where-did-you-find-us request failed",
    { error: error instanceof Error ? error.message : String(error) },
    LOG_SOURCE
  );
  return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
}

/** Whether Home asks this person: `{ ask }`. */
export async function GET(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE);
  if ("response" in auth) return auth.response;
  try {
    return NextResponse.json({ ask: await shouldAskFoundUs(auth.userId) });
  } catch (error) {
    return failed(error);
  }
}

/** `seen`, `skip` or `answer`, for the signed-in person only. */
export async function POST(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE);
  if ("response" in auth) return auth.response;
  const parsed = foundUsRequestSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  try {
    await recordFoundUs(auth.userId, parsed.data);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return failed(error);
  }
}
