import { NextRequest, NextResponse } from "next/server";

import {
  authorizeFocus,
  failure,
  parseFocusBody,
} from "@/services/day-focus/http";
import { focusSetSchema } from "@/services/day-focus/rules";
import { getDayFocus, setDayFocus } from "@/services/day-focus/service";

import { authenticateRequest } from "@/lib/auth/api-auth";

const LOG_SOURCE = "day-focus-api";
const ROUTE = "day-focus";

/**
 * GET /api/day-focus?from=YYYY-MM-DD&to=YYYY-MM-DD[&include=counts]
 * At most 62 days; default today through today + 6.
 */
export async function GET(request: NextRequest) {
  const auth = await authorizeFocus(
    request,
    ROUTE,
    await authenticateRequest(request, LOG_SOURCE)
  );
  if ("response" in auth) return auth.response;
  try {
    const params = request.nextUrl.searchParams;
    return NextResponse.json(
      await getDayFocus(auth.userId, {
        from: params.get("from") ?? undefined,
        to: params.get("to") ?? undefined,
        counts: (params.get("include") ?? "").split(",").includes("counts"),
      })
    );
  } catch (error) {
    return failure(error, LOG_SOURCE);
  }
}

/** PUT /api/day-focus { date, kind: "planned" | "worked", projectIds }. */
export async function PUT(request: NextRequest) {
  const auth = await authorizeFocus(
    request,
    ROUTE,
    await authenticateRequest(request, LOG_SOURCE)
  );
  if ("response" in auth) return auth.response;
  try {
    const input = await parseFocusBody(request, focusSetSchema);
    return NextResponse.json({
      day: await setDayFocus(auth.userId, input, auth.actor),
    });
  } catch (error) {
    return failure(error, LOG_SOURCE);
  }
}
