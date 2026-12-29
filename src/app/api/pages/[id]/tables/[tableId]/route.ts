import { NextRequest, NextResponse } from "next/server";

import {
  exportPageTableXlsx,
  getPageTable,
} from "@/services/pages/table-service";

import { exportFileName } from "@/lib/pages/export-markdown";
import { XLSX_CONTENT_TYPE } from "@/lib/pages/table-xlsx";

import {
  authenticateTableCaller,
  notFound,
  tableErrorResponse,
} from "../shared";

type RouteContext = { params: Promise<{ id: string; tableId: string }> };

/**
 * `GET /api/pages/:id/tables/:tableId` - one table with its rows
 * (`offset`, `limit`), or with `?format=xlsx` the whole table as a
 * spreadsheet file.
 */
export async function GET(request: NextRequest, { params }: RouteContext) {
  const caller = await authenticateTableCaller(request, "read");
  if ("response" in caller) return caller.response;
  const { id, tableId } = await params;
  const query = request.nextUrl.searchParams;
  const format = query.get("format") ?? "json";
  if (format !== "json" && format !== "xlsx") {
    return NextResponse.json(
      { error: "Unsupported format", formats: ["json", "xlsx"] },
      { status: 400 }
    );
  }
  try {
    if (format === "json") {
      const count = (name: string) => {
        const value = Number(query.get(name) ?? NaN);
        return Number.isInteger(value) && value >= 0 ? value : undefined;
      };
      const table = await getPageTable(caller.actor, id, tableId, {
        offset: count("offset"),
        limit: count("limit"),
      });
      return table ? NextResponse.json(table) : notFound();
    }
    const exported = await exportPageTableXlsx(caller.actor, id, tableId);
    if (!exported) return notFound();
    const name = exportFileName(exported.title, "xlsx");
    const ascii = name.replace(/[^\x20-\x7e]+/g, "_").replace(/["\\]/g, "_");
    return new NextResponse(new Uint8Array(exported.file), {
      status: 200,
      headers: {
        "Content-Type": XLSX_CONTENT_TYPE,
        "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return tableErrorResponse(error, "Could not read the table.");
  }
}
