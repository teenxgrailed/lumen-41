import { NextRequest, NextResponse } from "next/server";

import {
  authorizeFocus,
  failure,
  parseFocusBody,
} from "@/services/day-focus/http";
import { proposalSchema } from "@/services/day-focus/rules";
import { proposeFocus } from "@/services/day-focus/service";

import { authenticateRequest } from "@/lib/auth/api-auth";

const LOG_SOURCE = "day-focus-proposals-api";
const ROUTE = "day-focus-proposals";

/** POST /api/day-focus/proposals { date, projectId, note? }: suggest, never set. */
export async function POST(request: NextRequest) {
  const allowed = await authorizeFocus(
    request,
    ROUTE,
    await authenticateRequest(request, LOG_SOURCE)
  );
  if ("response" in allowed) return allowed.response;
  try {
    const input = await parseFocusBody(request, proposalSchema);
    return NextResponse.json(
      { proposal: await proposeFocus(allowed.userId, input, "api") },
      { status: 201 }
    );
  } catch (error) {
    return failure(error, LOG_SOURCE);
  }
}
