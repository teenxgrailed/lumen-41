import { NextRequest, NextResponse } from "next/server";

import { authorizeFocus, failure } from "@/services/day-focus/http";
import { acceptProposal } from "@/services/day-focus/service";

import { authenticateRequest } from "@/lib/auth/api-auth";

const LOG_SOURCE = "day-focus-accept-api";
const ROUTE = "day-focus-proposals";
type RouteContext = { params: Promise<{ id: string }> };

/** POST /api/day-focus/proposals/[id]/accept: append to the day's planned list. */
export async function POST(request: NextRequest, { params }: RouteContext) {
  const auth = await authorizeFocus(
    request,
    ROUTE,
    await authenticateRequest(request, LOG_SOURCE)
  );
  if ("response" in auth) return auth.response;
  try {
    const { id } = await params;
    return NextResponse.json({
      day: await acceptProposal(auth.userId, id, auth.actor),
    });
  } catch (error) {
    return failure(error, LOG_SOURCE);
  }
}
