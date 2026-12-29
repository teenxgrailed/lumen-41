/**
 * What the page table routes share: who is calling (a signed-in person or a
 * connector token), how a body is read and how a refusal is answered.
 */
import { NextRequest, NextResponse } from "next/server";

import { authenticateConnectorRequest } from "@/services/connectors/auth";
import type { PageActor } from "@/services/pages/page-model";
import {
  PageBlockIdentityError,
  PageCollaborationActiveError,
  PageRevisionConflictError,
} from "@/services/pages/page-write-path";
import { LiveTableUncertainError } from "@/services/pages/table-live";
import { PageAuthor, WorkspaceRole } from "@prisma/client";
import { z } from "zod";

import { routeErrorResponse } from "@/lib/api/route-error";
import { authenticateRequest } from "@/lib/auth/api-auth";
import {
  TABLE_MAX_COLUMNS,
  TABLE_MAX_ROWS_PER_WRITE,
  TABLE_MAX_WRITE_LENGTH,
  TableConflictError,
  TableInputError,
  TableNotFoundError,
} from "@/lib/pages/table-data";
import { publishRealtimeEventSafe } from "@/lib/realtime/publish";

export const LOG_SOURCE = "PageTableAPI";

export interface TableCaller {
  userId: string;
  actor: PageActor;
  createdBy: PageAuthor;
}

/**
 * A request with a bearer token is a connector: it needs the token's scopes
 * and, like every AI caller, cannot reach private pages. Anything else is the
 * signed-in person.
 */
export async function authenticateTableCaller(
  request: NextRequest,
  access: "read" | "write"
): Promise<TableCaller | { response: NextResponse }> {
  const role = access === "write" ? WorkspaceRole.EDITOR : WorkspaceRole.VIEWER;
  if (/^bearer /i.test(request.headers.get("authorization") ?? "")) {
    const auth = await authenticateConnectorRequest(request, role);
    if (auth.response) return { response: auth.response };
    return {
      userId: auth.userId,
      actor: { userId: auth.userId, workspace: auth.workspace, ai: true },
      createdBy: PageAuthor.AI,
    };
  }
  const auth = await authenticateRequest(request, LOG_SOURCE);
  if (auth.response) return { response: auth.response };
  return {
    userId: auth.userId,
    actor: { userId: auth.userId, workspace: auth.workspace },
    createdBy: PageAuthor.HUMAN,
  };
}

const value = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const rowSchema = z.union([
  z.array(value).max(TABLE_MAX_COLUMNS),
  z.record(z.string(), value),
]);
export const rowsSchema = z.array(rowSchema).max(TABLE_MAX_ROWS_PER_WRITE);

export async function readBody<T extends z.ZodTypeAny>(
  request: NextRequest,
  schema: T
): Promise<{ data: z.infer<T> } | { response: NextResponse }> {
  const text = await request.text();
  // Room for the JSON around the longest text one write may carry.
  if (text.length > TABLE_MAX_WRITE_LENGTH * 3) {
    return {
      response: NextResponse.json(
        { error: "Request is too large" },
        { status: 413 }
      ),
    };
  }
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Reported by the schema below.
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return { data: parsed.data };
  const issue = parsed.error.issues[0];
  return {
    response: NextResponse.json(
      {
        error: `${issue.path.join(".") || "body"}: ${issue.message}`,
      },
      { status: 400 }
    ),
  };
}

export const notFound = () =>
  NextResponse.json({ error: "Page not found" }, { status: 404 });

export async function changed(caller: TableCaller) {
  await publishRealtimeEventSafe(caller.userId, "docs-updated");
}

export function tableErrorResponse(error: unknown, message: string) {
  const status =
    error instanceof TableInputError
      ? 400
      : error instanceof TableNotFoundError
        ? 404
        : error instanceof TableConflictError ||
            error instanceof LiveTableUncertainError
          ? 409
          : null;
  if (status && error instanceof Error) {
    return NextResponse.json({ error: error.message }, { status });
  }
  if (
    error instanceof PageBlockIdentityError ||
    error instanceof PageCollaborationActiveError ||
    error instanceof PageRevisionConflictError
  ) {
    return NextResponse.json({ error: error.code }, { status: 409 });
  }
  return routeErrorResponse(error, message, LOG_SOURCE, message);
}
