import { NextRequest, NextResponse } from "next/server";

import { appendPageTableRows } from "@/services/pages/table-service";
import { z } from "zod";

import {
  authenticateTableCaller,
  changed,
  notFound,
  readBody,
  rowsSchema,
  tableErrorResponse,
} from "../../shared";

type RouteContext = { params: Promise<{ id: string; tableId: string }> };

const appendSchema = z.object({ rows: rowsSchema.min(1) }).strict();

/** `POST …/tables/:tableId/rows` - adds rows after the last one. */
export async function POST(request: NextRequest, { params }: RouteContext) {
  const caller = await authenticateTableCaller(request, "write");
  if ("response" in caller) return caller.response;
  const { id, tableId } = await params;
  try {
    const body = await readBody(request, appendSchema);
    if ("response" in body) return body.response;
    const table = await appendPageTableRows(
      caller.actor,
      id,
      tableId,
      body.data.rows,
      caller.createdBy
    );
    if (!table) return notFound();
    await changed(caller);
    return NextResponse.json(table);
  } catch (error) {
    return tableErrorResponse(error, "Could not add the rows.");
  }
}
