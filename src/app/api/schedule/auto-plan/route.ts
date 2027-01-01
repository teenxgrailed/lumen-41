import { NextRequest, NextResponse } from "next/server";

import { automaticRuns, movedLine } from "@/services/scheduling/auto-plan";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { addDays, newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "auto-plan-route";

const nothing = () => NextResponse.json({ actionId: null, message: null });

/**
 * The last replan that ran by itself and can still be undone, so that a person
 * whose app was closed at the time sees it when they open it.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateRequest(request, LOG_SOURCE);
  if ("response" in auth) return auth.response;

  const action = await prisma.agentAction.findFirst({
    where: {
      ...automaticRuns(auth.userId),
      createdAt: { gte: addDays(newDate(), -1) },
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      before: true,
      input: true,
      undoableUntil: true,
    },
  });
  if (
    !action ||
    action.status !== "applied" ||
    !action.undoableUntil ||
    action.undoableUntil < newDate()
  ) {
    return nothing();
  }

  const before =
    (action.before as {
      tasks?: { id: string; scheduledStart: string | null }[];
    } | null) ?? null;
  const was = new Map(
    (before?.tasks ?? []).map((task) => [task.id, task.scheduledStart])
  );
  const rows = await prisma.task.findMany({
    where: { id: { in: [...was.keys()] } },
    select: { id: true, scheduledStart: true },
  });
  // What the person changed themselves is not Needt's move.
  const edited = new Set(
    (action.input as { edited?: string[] } | null)?.edited ?? []
  );
  const moved = rows.filter(
    (row) =>
      !edited.has(row.id) &&
      (row.scheduledStart?.toISOString() ?? null) !== was.get(row.id)
  ).length;
  if (!moved) return nothing();
  return NextResponse.json({ actionId: action.id, message: movedLine(moved) });
}
