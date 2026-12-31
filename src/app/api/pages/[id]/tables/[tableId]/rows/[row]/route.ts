import { NextRequest, NextResponse } from "next/server";

import { updatePageTableRow } from "@/services/pages/table-service";
import { z } from "zod";

import {
  authenticateTableCaller,
  changed,
  notFound,
  readBody,
  rowSchema,
  tableErrorResponse,
} from "../../../shared";

type RouteContext = {
  params: Promise<{ id: string; tableId: string; row: string }>;
};

const updateSchema = z
  .object({ values: rowSchema, expect: rowSchema.optional() })
  .strict();

/** `PATCH …/tables/:tableId/rows/:row` - changes cells of one row (from 1). */
export async function PATCH(request: NextRequest, { params }: RouteContext) {
  const caller = await authenticateTableCaller(request, "write");
  if ("response" in caller) return caller.response;
  const { id, tableId, row } = await params;
  try {
    const body = await readBody(request, updateSchema);
    if ("response" in body) return body.response;
    const table = await updatePageTableRow(
      caller.actor,
      id,
      tableId,
      {
        row: Number(row),
        values: body.data.values,
        expect: body.data.expect,
      },
      caller.createdBy
    );
    if (!table) return notFound();
    await changed(caller);
    return NextResponse.json(table);
  } catch (error) {
    return tableErrorResponse(error, "Could not change the row.");
  }
}
