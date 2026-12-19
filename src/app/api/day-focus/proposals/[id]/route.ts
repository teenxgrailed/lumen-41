import { NextRequest, NextResponse } from "next/server";

import { authorizeFocus, failure } from "@/services/day-focus/http";
import { dismissProposal } from "@/services/day-focus/service";

import { authenticateRequest } from "@/lib/auth/api-auth";

const LOG_SOURCE = "day-focus-proposal-api";
const ROUTE = "day-focus-proposals";
type RouteContext = { params: Promise<{ id: string }> };

/** DELETE /api/day-focus/proposals/[id]: dismiss (remembered for 7 days). */
export async function DELETE(request: NextRequest, { params }: RouteContext) {
  const auth = await authorizeFocus(
    request,
    ROUTE,
    await authenticateRequest(request, LOG_SOURCE)
  );
  if ("response" in auth) return auth.response;
  try {
    const { id } = await params;
    return NextResponse.json({ day: await dismissProposal(auth.userId, id) });
  } catch (error) {
    return failure(error, LOG_SOURCE);
  }
}
