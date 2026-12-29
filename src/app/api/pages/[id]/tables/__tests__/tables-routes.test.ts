import { NextRequest } from "next/server";

import { authenticateBearer } from "@/services/connectors/bearer";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { resolveWorkspaceAccess } from "@/lib/auth/workspace-auth";
import { XLSX_CONTENT_TYPE } from "@/lib/pages/table-xlsx";
import { publishRealtimeEventSafe } from "@/lib/realtime/publish";

import {
  type FakeDb,
  fakePagesDb,
} from "../../../../../../services/pages/__tests__/fake-pages";
import { GET as readOne } from "../[tableId]/route";
import { PATCH as changeRow } from "../[tableId]/rows/[row]/route";
import { POST as addRows } from "../[tableId]/rows/route";
import { POST as create, GET as list } from "../route";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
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
  publishRealtimeEventSafe: jest.fn(),
}));
jest.mock("@/lib/security/rate-limit", () => ({
  enforceRateLimits: jest.fn().mockResolvedValue(null),
  accountRule: jest.fn(),
}));

const workspace = {
  enabled: true,
  workspaceId: "ws-1",
  workspaceKind: WorkspaceKind.PERSONAL,
  role: WorkspaceRole.OWNER,
  dataScope: { mode: "workspace" as const, workspaceId: "ws-1" },
};

let db: FakeDb;

const request = (method: string, body?: unknown, query = "", token = "") =>
  new NextRequest(`http://localhost/api/pages/x/tables${query}`, {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    ...(body === undefined
      ? {}
      : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
const params = <T>(value: T) => ({ params: Promise.resolve(value) });

async function makeTable(pageId = "plan") {
  const response = await create(
    request("POST", {
      columns: [{ name: "Name" }, { name: "Price", type: "number" }],
      rows: [["=1+1", 5]],
    }),
    params({ id: pageId })
  );
  expect(response.status).toBe(201);
  return (await response.json()).tableId as string;
}

beforeEach(() => {
  jest.clearAllMocks();
  db = fakePagesDb([
    { id: "plan" },
    { id: "secret", isPrivate: true },
    { id: "theirs", userId: "user-2", isPrivate: true },
  ]);
  jest.mocked(authenticateRequest).mockResolvedValue({
    userId: "user-1",
    workspace,
  });
  jest.mocked(authenticateBearer).mockResolvedValue({
    userId: "user-1",
    kind: "personal",
    scopes: ["needt.read", "needt.write"],
  });
  jest.mocked(resolveWorkspaceAccess).mockResolvedValue(workspace);
});

describe("page table routes", () => {
  it("creates, lists, appends, updates and reads", async () => {
    const tableId = await makeTable();
    const at = { id: "plan", tableId };
    const added = await addRows(
      request("POST", { rows: [{ Name: "Bag", Price: "2,5" }] }),
      params(at)
    );
    expect(added.status).toBe(200);
    const updated = await changeRow(
      request("PATCH", { values: { Price: 9 }, expect: { Name: "Bag" } }),
      params({ ...at, row: "2" })
    );
    expect(await updated.json()).toMatchObject({ rows: [["Bag", "9"]] });
    const read = await readOne(
      request("GET", undefined, "?offset=1"),
      params(at)
    );
    expect(await read.json()).toMatchObject({ rowCount: 2, firstRow: 2 });
    const listed = await list(request("GET"), params({ id: "plan" }));
    expect((await listed.json()).tables).toEqual([
      expect.objectContaining({ tableId, rowCount: 2 }),
    ]);
    expect(publishRealtimeEventSafe).toHaveBeenCalledTimes(3);
  });

  it("answers bad input with what is wrong", async () => {
    const tableId = await makeTable();
    const at = { id: "plan", tableId };
    const cases = [
      await addRows(request("POST", { rows: [["x", "soon"]] }), params(at)),
      await addRows(request("POST", "not json"), params(at)),
      await addRows(request("POST", { rows: [] }), params(at)),
      await changeRow(
        request("PATCH", { values: ["x"] }),
        params({ ...at, row: "7" })
      ),
    ];
    expect(cases.map((response) => response.status)).toEqual([
      400, 400, 400, 400,
    ]);
    expect((await cases[0].json()).error).toContain('column "Price"');

    const stale = await changeRow(
      request("PATCH", { values: ["x"], expect: ["other"] }),
      params({ ...at, row: "1" })
    );
    expect(stale.status).toBe(409);
    const missing = await readOne(
      request("GET"),
      params({ id: "plan", tableId: "nope" })
    );
    expect(missing.status).toBe(404);
    const huge = await addRows(
      request("POST", " ".repeat(300_001)),
      params(at)
    );
    expect(huge.status).toBe(413);
  });

  it("refuses a page the person cannot open", async () => {
    db.addTable("theirs", "t9", [["private words"]]);
    jest.mocked(authenticateRequest).mockResolvedValue({
      userId: "user-1",
      workspace: { ...workspace, role: WorkspaceRole.VIEWER },
    });
    for (const response of [
      await list(request("GET"), params({ id: "theirs" })),
      await readOne(
        request("GET", undefined, "?format=xlsx"),
        params({ id: "theirs", tableId: "t9" })
      ),
      await addRows(
        request("POST", { rows: [["x"]] }),
        params({ id: "theirs", tableId: "t9" })
      ),
    ]) {
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("private words");
    }
    expect(db.revisions).toHaveLength(0);
  });

  it("keeps a connector token out of private pages", async () => {
    db.addTable("secret", "t2", [["private words"]]);
    const at = { id: "secret", tableId: "t2" };
    // The person reads it; their token does not.
    expect((await readOne(request("GET"), params(at))).status).toBe(200);
    for (const response of [
      await readOne(request("GET", undefined, "", "tok"), params(at)),
      await readOne(
        request("GET", undefined, "?format=xlsx", "tok"),
        params(at)
      ),
      await addRows(request("POST", { rows: [["x"]] }, "", "tok"), params(at)),
    ]) {
      expect(response.status).toBe(404);
    }
    expect(db.revisions).toHaveLength(0);
  });

  it("needs a valid token with the write scope to write", async () => {
    db.addTable("plan", "t3", [["a"]]);
    const at = { id: "plan", tableId: "t3" };
    const write = () =>
      addRows(request("POST", { rows: [["x"]] }, "", "tok"), params(at));
    jest.mocked(authenticateBearer).mockResolvedValue(null);
    expect((await write()).status).toBe(401);
    jest.mocked(authenticateBearer).mockResolvedValue({
      userId: "user-1",
      kind: "personal",
      scopes: ["needt.read"],
    });
    expect((await write()).status).toBe(403);
    expect(authenticateRequest).not.toHaveBeenCalled();
    expect(db.revisions).toHaveLength(0);
  });

  it("marks what a connector writes as AI work", async () => {
    db.addTable("plan", "t4", [["a"]]);
    const response = await addRows(
      request("POST", { rows: [["x"]] }, "", "tok"),
      params({ id: "plan", tableId: "t4" })
    );
    expect(response.status).toBe(200);
    // The version kept before the change says an AI made it.
    expect(db.revisions.at(-1)).toMatchObject({ createdBy: "AI" });
  });

  it("refuses while the page is open and live editing is off", async () => {
    db.addTable("plan", "t5", [["a"]]);
    db.sessions.push({
      pageId: "plan",
      sessionId: "s",
      expiresAt: new Date(Date.now() + 60_000),
    });
    process.env.COLLABORATION_DISABLED = "1";
    const response = await addRows(
      request("POST", { rows: [["x"]] }),
      params({ id: "plan", tableId: "t5" })
    );
    delete process.env.COLLABORATION_DISABLED;
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "PAGE_COLLABORATION_ACTIVE",
    });
  });

  it("downloads the table as a spreadsheet", async () => {
    const tableId = await makeTable();
    const response = await readOne(
      request("GET", undefined, "?format=xlsx"),
      params({ id: "plan", tableId })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(XLSX_CONTENT_TYPE);
    expect(response.headers.get("content-disposition")).toContain(
      'filename="Page-plan.xlsx"'
    );
    const file = Buffer.from(await response.arrayBuffer());
    expect(file.subarray(0, 2).toString()).toBe("PK");
    expect(
      (
        await readOne(
          request("GET", undefined, "?format=csv"),
          params({ id: "plan", tableId })
        )
      ).status
    ).toBe(400);
  });
});
