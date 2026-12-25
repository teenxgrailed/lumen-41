import { NextRequest, NextResponse } from "next/server";

import {
  TEST_ALERT_COOLDOWN_SECONDS,
  sendTestAlert,
  testAlertRecipient,
} from "@/services/operations/test-alert";

import { routeErrorResponse } from "@/lib/api/route-error";
import { requireAdmin } from "@/lib/auth/api-auth";

const LOG_SOURCE = "AdminTestAlertAPI";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

/** GET /api/admin/operations/test-alert : the address a test goes to. */
export async function GET(request: NextRequest) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  return NextResponse.json({ to: testAlertRecipient() }, { headers: NO_STORE });
}

/**
 * POST /api/admin/operations/test-alert : "Send a test alert". The request
 * body is never read, so the caller cannot choose the address or the text.
 */
export async function POST(request: NextRequest) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const result = await sendTestAlert();
    if (result.sent) {
      return NextResponse.json(result, { headers: NO_STORE });
    }
    const { status, ...body } = result;
    return NextResponse.json(body, {
      status,
      headers:
        status === 429
          ? {
              ...NO_STORE,
              "Retry-After": String(TEST_ALERT_COOLDOWN_SECONDS),
            }
          : NO_STORE,
    });
  } catch (error) {
    return routeErrorResponse(
      error,
      "Test alert failed",
      LOG_SOURCE,
      "Failed. The test alert could not be sent."
    );
  }
}
