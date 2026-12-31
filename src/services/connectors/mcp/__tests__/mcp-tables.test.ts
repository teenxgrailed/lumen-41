/**
 * The table tools end to end through POST /api/mcp: real services, page write
 * path and private-page rules over an in-memory database.
 */
import { NextRequest } from "next/server";

import { POST } from "@/app/api/mcp/route";
import {
  type BearerAuth,
  authenticateBearer,
} from "@/services/connectors/bearer";
import { listMcpTools } from "@/services/connectors/mcp/tools";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { resolveWorkspaceAccess } from "@/lib/auth/workspace-auth";
import { readTable } from "@/lib/pages/table-data";

import { type FakeDb, fakePagesDb } from "../../../pages/__tests__/fake-pages";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/services/connectors/bearer", () => ({
  ...jest.requireActual("@/services/connectors/bearer"),
  authenticateBearer: jest.fn(),
}));
jest.mock("@/lib/auth/workspace-auth", () => ({
  ...jest.requireActual("@/lib/auth/workspace-auth"),
  resolveWorkspaceAccess: jest.fn(),
}));
jest.mock("@/lib/auth/email-verification-access", () => ({
  getEmailVerificationStatus: jest
    .fn()
    .mockResolvedValue({ required: false, verified: true }),
}));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEvent: jest.fn(),
  publishRealtimeEventSafe: jest.fn(),
}));
jest.mock("@/lib/security/rate-limit", () => ({
  enforceRateLimits: jest.fn().mockResolvedValue(null),
  ipRule: jest.fn(),
  accountRule: jest.fn(),
}));

let db: FakeDb;

const workspace = (role: WorkspaceRole) => ({
  enabled: true,
  workspaceId: "ws-1",
  workspaceKind: WorkspaceKind.PERSONAL,
  role,
  dataScope: { mode: "workspace" as const, workspaceId: "ws-1" },
});

const token: BearerAuth = {
  userId: "user-1",
  kind: "personal",
  scopes: ["needt.read", "needt.write"],
};

async function call(name: string, args: Record<string, unknown>) {
  const response = await POST(
    new NextRequest("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer good-token",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    })
  );
  const body = await response.json();
  const text = body.result?.content[0].text;
  let payload = body;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { error: text };
    }
  }
  return {
    isError: body.result?.isError === true || Boolean(body.error),
    payload,
  };
}

const columns = [
  { name: "Item" },
  { name: "State", type: "select", options: ["Open", "Done"] },
  { name: "Price", type: "number" },
];

beforeEach(() => {
  jest.clearAllMocks();
  db = fakePagesDb([
    { id: "plan" },
    { id: "journal", isPrivate: true },
    { id: "daily", parentId: "journal" },
  ]);
  jest.mocked(authenticateBearer).mockResolvedValue(token);
  jest
    .mocked(resolveWorkspaceAccess)
    .mockResolvedValue(workspace(WorkspaceRole.OWNER));
});

describe("MCP table tools", () => {
  it("creates a table on a page, adds rows, updates one and reads it", async () => {
    const created = await call("needt_create_table", {
      pageId: "plan",
      columns,
      rows: [["Coat", "open", 120]],
    });
    expect(created.isError).toBe(false);
    const { tableId } = created.payload;

    const added = await call("needt_add_table_rows", {
      pageId: "plan",
      tableId,
      rows: [{ Item: "Bag" }, ["Hat", null, "1,5"]],
    });
    expect(added.payload.rowCount).toBe(3);

    const updated = await call("needt_update_table_row", {
      pageId: "plan",
      tableId,
      row: 2,
      values: { State: "done" },
      expect: { Item: "Bag" },
    });
    expect(updated.payload.rows).toEqual([["Bag", "Done", ""]]);
    expect(updated.payload.firstRow).toBe(2);

    const listed = await call("needt_get_table", { pageId: "plan" });
    expect(listed.payload.tables).toEqual([
      expect.objectContaining({ tableId, rowCount: 3 }),
    ]);
    const read = await call("needt_get_table", {
      pageId: "plan",
      tableId,
      offset: 2,
    });
    expect(read.payload.rows).toEqual([["Hat", "", "1.5"]]);

    // Saved as a table block, with history, and the old content still there.
    const blocks = db.blocksOf("plan");
    expect(blocks.map((block) => block.type)).toEqual(["PARAGRAPH", "TABLE"]);
    expect(blocks[1].id).toBe(tableId);
    expect(readTable(blocks[1].content.json).rows).toHaveLength(3);
    expect(db.revisions.length).toBe(3);
    expect(db.page("plan").contentRevision).toBe(4);
  });

  it("answers an update of an early row of a long table with that row", async () => {
    const rows = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => [`r${from + i}`]);
    const { payload } = await call("needt_create_table", {
      pageId: "plan",
      columns,
      rows: rows(1, 200),
    });
    const at = { pageId: "plan", tableId: payload.tableId };
    await call("needt_add_table_rows", { ...at, rows: rows(201, 100) });
    for (const row of [2, 150, 300]) {
      const updated = await call("needt_update_table_row", {
        ...at,
        row,
        values: { State: "done" },
      });
      expect(updated.payload).toMatchObject({
        rowCount: 300,
        firstRow: row,
        rows: [[`r${row}`, "Done", ""]],
      });
    }
  });

  it("makes a new page for a table", async () => {
    const created = await call("needt_create_table", {
      title: "Stock",
      columns,
    });
    expect(created.isError).toBe(false);
    expect(db.page(created.payload.pageId).title).toBe("Stock");
    expect(db.blocksOf(created.payload.pageId).map((b) => b.type)).toEqual([
      "TABLE",
    ]);
  });

  it("asks for a page or a title, not both or neither", async () => {
    for (const args of [{ columns }, { pageId: "plan", title: "x", columns }]) {
      const refused = await call("needt_create_table", args);
      expect(refused.payload.status).toBe(400);
    }
    expect(db.revisions).toHaveLength(0);
  });

  it("keeps both of two appends sent at once", async () => {
    const { payload } = await call("needt_create_table", {
      pageId: "plan",
      columns,
    });
    const add = (item: string) =>
      call("needt_add_table_rows", {
        pageId: "plan",
        tableId: payload.tableId,
        rows: [[item]],
      });
    const results = await Promise.all([add("a"), add("b"), add("c")]);
    expect(results.map((result) => result.isError)).toEqual([
      false,
      false,
      false,
    ]);
    const table = db.blocksOf("plan")[1];
    expect(
      readTable(table.content.json)
        .rows.map((row) => row[0])
        .sort()
    ).toEqual(["a", "b", "c"]);
  });

  it("refuses bad values and writes nothing", async () => {
    const { payload } = await call("needt_create_table", {
      pageId: "plan",
      columns,
    });
    const revision = db.page("plan").contentRevision;
    const refused = await call("needt_add_table_rows", {
      pageId: "plan",
      tableId: payload.tableId,
      rows: [["ok"], ["x", "Later"]],
    });
    expect(refused.payload).toEqual({
      status: 400,
      error:
        'Row 2: "Later" is not one of the options (Open, Done) (column "State")',
    });
    const missing = await call("needt_add_table_rows", {
      pageId: "plan",
      tableId: "nope",
      rows: [["x"]],
    });
    expect(missing.payload.status).toBe(404);
    expect(db.page("plan").contentRevision).toBe(revision);
  });

  it("never reads or writes a table in a private tree", async () => {
    for (const pageId of ["journal", "daily"]) {
      db.addTable(pageId, "secret", [["private words"]]);
      for (const [name, args] of [
        ["needt_get_table", {}],
        ["needt_get_table", { tableId: "secret" }],
        ["needt_add_table_rows", { tableId: "secret", rows: [["x"]] }],
        [
          "needt_update_table_row",
          { tableId: "secret", row: 1, values: ["x"] },
        ],
        ["needt_create_table", { columns }],
      ] as const) {
        const refused = await call(name, { pageId, ...args });
        expect(refused.payload.status).toBe(404);
        expect(JSON.stringify(refused.payload)).not.toContain("private words");
      }
    }
    expect(db.revisions).toHaveLength(0);
  });

  it("refuses a viewer's write and a token without the write scope", async () => {
    db.addTable("plan", "t1", [["a"]]);
    jest
      .mocked(resolveWorkspaceAccess)
      .mockImplementation(async ({ requiredRole }) => {
        if (requiredRole !== WorkspaceRole.VIEWER) {
          const { WorkspaceAuthorizationError } = jest.requireActual<
            typeof import("@/lib/auth/workspace-auth")
          >("@/lib/auth/workspace-auth");
          throw new WorkspaceAuthorizationError(
            "No",
            403,
            "ACCESS_DENIED" as never
          );
        }
        return workspace(WorkspaceRole.VIEWER);
      });
    const args = { pageId: "plan", tableId: "t1", rows: [["x"]] };
    expect((await call("needt_add_table_rows", args)).payload.status).toBe(403);
    jest
      .mocked(authenticateBearer)
      .mockResolvedValue({ ...token, scopes: ["needt.read"] });
    expect((await call("needt_add_table_rows", args)).isError).toBe(true);
    expect(db.revisions).toHaveLength(0);
    // Reading stays open to both.
    expect(
      (await call("needt_get_table", { pageId: "plan" })).payload.tables
    ).toHaveLength(1);
  });

  it("lists schemas with real types and no null bounds", () => {
    const tools = listMcpTools(["needt.read", "needt.write"]).filter((tool) =>
      tool.name.includes("table")
    );
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "needt_add_table_rows",
      "needt_create_table",
      "needt_get_table",
      "needt_update_table_row",
    ]);
    const schemas = JSON.stringify(tools.map((tool) => tool.inputSchema));
    expect(schemas).not.toMatch(/"(minimum|maximum|minItems|maxItems)":null/);
    expect(schemas).toContain('"type":"null"');
  });
});
