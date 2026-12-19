import { NextRequest, NextResponse } from "next/server";

import {
  authorizeFocus,
  failure,
  parseFocusBody,
} from "@/services/day-focus/http";
import { rotationSchema } from "@/services/day-focus/rules";
import { getRotation, setRotation } from "@/services/day-focus/service";

import { authenticateRequest } from "@/lib/auth/api-auth";

const LOG_SOURCE = "day-focus-rotation-api";
const ROUTE = "day-focus-rotation";

/** GET /api/day-focus/rotation: weekday ("1" Monday .. "7") to ordered projects. */
export async function GET(request: NextRequest) {
  const auth = await authorizeFocus(
    request,
    ROUTE,
    await authenticateRequest(request, LOG_SOURCE)
  );
  if ("response" in auth) return auth.response;
  try {
    return NextResponse.json({ rotation: await getRotation(auth.userId) });
  } catch (error) {
    return failure(error, LOG_SOURCE);
  }
}

/** PUT /api/day-focus/rotation { rules: { "1": [ids], ... } }: omitted weekdays stay. */
export async function PUT(request: NextRequest) {
  const auth = await authorizeFocus(
    request,
    ROUTE,
    await authenticateRequest(request, LOG_SOURCE)
  );
  if ("response" in auth) return auth.response;
  try {
    const input = await parseFocusBody(request, rotationSchema);
    return NextResponse.json({
      rotation: await setRotation(auth.userId, input, auth.actor),
    });
  } catch (error) {
    return failure(error, LOG_SOURCE);
  }
}
