import { NextRequest, NextResponse } from "next/server";

import {
  createPageTable,
  listPageTables,
} from "@/services/pages/table-service";
import { z } from "zod";

import { TABLE_COLUMN_TYPES } from "@/lib/pages/table-columns";
import { TABLE_MAX_COLUMNS } from "@/lib/pages/table-data";

import {
  authenticateTableCaller,
  changed,
  notFound,
  readBody,
  rowsSchema,
  tableErrorResponse,
} from "./shared";

type RouteContext = { params: Promise<{ id: string }> };

const createSchema = z
  .object({
    columns: z
      .array(
        z
          .object({
            name: z.string(),
            type: z.enum(TABLE_COLUMN_TYPES).optional(),
            options: z
              .array(
                z.union([
                  z.string(),
                  z.object({ label: z.string(), color: z.string() }).strict(),
                ])
              )
              .optional(),
          })
          .strict()
      )
      .min(1)
      .max(TABLE_MAX_COLUMNS),
    rows: rowsSchema.optional(),
  })
  .strict();

/** `GET /api/pages/:id/tables` - the page's tables, without their rows. */
export async function GET(request: NextRequest, { params }: RouteContext) {
  const caller = await authenticateTableCaller(request, "read");
  if ("response" in caller) return caller.response;
  const { id } = await params;
  try {
    const tables = await listPageTables(caller.actor, id);
    return tables ? NextResponse.json(tables) : notFound();
  } catch (error) {
    return tableErrorResponse(error, "Could not read the tables.");
  }
}

/** `POST /api/pages/:id/tables` - adds a table at the end of the page. */
export async function POST(request: NextRequest, { params }: RouteContext) {
  const caller = await authenticateTableCaller(request, "write");
  if ("response" in caller) return caller.response;
  const { id } = await params;
  try {
    const body = await readBody(request, createSchema);
    if ("response" in body) return body.response;
    const table = await createPageTable(
      caller.actor,
      { ...body.data, pageId: id },
      caller.createdBy
    );
    if (!table) return notFound();
    await changed(caller);
    return NextResponse.json(table, { status: 201 });
  } catch (error) {
    return tableErrorResponse(error, "Could not add the table.");
  }
}
