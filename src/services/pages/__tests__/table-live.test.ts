/**
 * Table writes on a page somebody has open, against the real collaboration
 * server: a person's editor is one provider, our write is another. Only the
 * database and the workspace lookup are stand-ins.
 */
import { createCollaborationServer } from "@/collaboration/server";
import { issuePageCollaborationToken } from "@/services/pages/page-collaboration-token";
import { PageCollaborationActiveError } from "@/services/pages/page-write-path";
import {
  appendPageTableRows,
  createPageTable,
  getPageTable,
  updatePageTableRow,
} from "@/services/pages/table-service";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { PageAuthor, WorkspaceKind, WorkspaceRole } from "@prisma/client";
import { type AddressInfo, type Socket, createServer } from "node:net";
import { yXmlFragmentToProsemirrorJSON } from "y-prosemirror";

import { resolveWorkspaceAccess } from "@/lib/auth/workspace-auth";
import { Yjs as Y } from "@/lib/collaboration/yjs";
import { pageEditorSchema } from "@/lib/pages/page-editor-schema";
import {
  TableConflictError,
  TableInputError,
  readTable,
} from "@/lib/pages/table-data";

import { type FakeDb, fakePagesDb } from "./fake-pages";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/lib/auth/workspace-auth", () => ({
  ...jest.requireActual("@/lib/auth/workspace-auth"),
  resolveWorkspaceAccess: jest.fn(),
}));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEvent: jest.fn(),
  publishRealtimeEventSafe: jest.fn(),
}));

const workspace = {
  enabled: true,
  workspaceId: "ws-1",
  workspaceKind: WorkspaceKind.PERSONAL,
  role: WorkspaceRole.OWNER,
  dataScope: { mode: "workspace" as const, workspaceId: "ws-1" },
};
const person = { userId: "user-1", workspace };
const claude = { ...person, ai: true };

let db: FakeDb;
let server: ReturnType<typeof createCollaborationServer>;
const open: HocuspocusProvider[] = [];

/** Somebody's editor on the page. */
async function openPage(pageId: string) {
  const issued = await issuePageCollaborationToken(person, pageId, null);
  const document = new Y.Doc();
  const provider = await new Promise<HocuspocusProvider>((resolve, reject) => {
    const created = new HocuspocusProvider({
      url: process.env.COLLABORATION_INTERNAL_URL!,
      name: `page:v2:${pageId}`,
      document,
      token: issued!.token,
      awareness: null,
      onSynced: () => resolve(created),
      onAuthenticationFailed: () => reject(new Error("auth")),
    });
  });
  open.push(provider);
  const fragment = document.getXmlFragment("default");
  return {
    document,
    provider,
    fragment,
    /** The cell's text node, to type into. */
    cell(table: number, row: number, column: number) {
      const element = fragment.get(table) as Y.XmlElement;
      const cell = (element.get(row) as Y.XmlElement).get(
        column
      ) as Y.XmlElement;
      return cell.get(0) as Y.XmlElement;
    },
    text: () => fragment.toString(),
  };
}

async function until(check: () => boolean, ms = 6_000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("condition never held");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const savedRows = (pageId: string) => {
  const block = db.blocksOf(pageId).find((b) => b.id === "t1");
  return block ? readTable(block.content.json).rows : [];
};

beforeAll(async () => {
  process.env.COLLABORATION_SECRET = "test-secret";
  server = createCollaborationServer({
    address: "127.0.0.1",
    port: 0,
    useRedis: false,
    authorizationRecheckIntervalMs: 0,
  });
  await server.listen();
});

afterAll(async () => {
  await server.destroy();
});

beforeEach(() => {
  process.env.COLLABORATION_INTERNAL_URL = `ws://127.0.0.1:${server.address.port}`;
  jest.mocked(resolveWorkspaceAccess).mockResolvedValue(workspace);
});

afterEach(async () => {
  for (const provider of open.splice(0)) provider.destroy();
  // Let the server store and unload before the next database replaces this one.
  await until(() => server.hocuspocus.getDocumentsCount() === 0);
});

let pages = 0;
/** A fresh page per test: the server keeps rooms by name. */
function seed(extra: { isPrivate?: boolean } = {}) {
  const pageId = `plan-${(pages += 1)}`;
  db = fakePagesDb([{ id: pageId, ...extra }]);
  db.addTable(pageId, "t1", [["first"]]);
  return pageId;
}

describe("a table on an open page", () => {
  it("adds rows the person sees, and saves them", async () => {
    const pageId = seed();
    const editor = await openPage(pageId);
    expect(db.sessions).toHaveLength(1);

    const result = await appendPageTableRows(
      claude,
      pageId,
      "t1",
      [["second"], ["two\nlines"]],
      PageAuthor.AI
    );
    expect(result).toMatchObject({ live: true, rowCount: 3 });

    await until(() => editor.text().includes("second"));
    expect(editor.text()).toContain("two<hardbreak></hardbreak>lines");
    await until(() => savedRows(pageId).length === 3);
    expect(savedRows(pageId)).toEqual([["first"], ["second"], ["two\nlines"]]);
  });

  it("keeps parallel appends and what the person types meanwhile", async () => {
    const pageId = seed();
    const editor = await openPage(pageId);
    const add = (value: string) =>
      appendPageTableRows(claude, pageId, "t1", [[value]], PageAuthor.AI);
    const writes = Promise.all([add("a"), add("b"), add("c")]);
    // The person edits the first cell while the writes are on their way.
    const paragraph = editor.cell(1, 1, 0);
    (paragraph.get(0) as Y.XmlText).insert(5, " (mine)");
    await writes;

    await until(() => savedRows(pageId).length === 4);
    expect(
      savedRows(pageId)
        .map((row) => row[0])
        .sort()
    ).toEqual(["a", "b", "c", "first (mine)"]);
    await until(() => ["a", "b", "c"].every((v) => editor.text().includes(v)));
  });

  it("changes one row and reads what is not saved yet", async () => {
    const pageId = seed();
    const editor = await openPage(pageId);
    await appendPageTableRows(claude, pageId, "t1", [["x"]], PageAuthor.AI);
    const updated = await updatePageTableRow(
      claude,
      pageId,
      "t1",
      { row: 2, values: ["y"], expect: ["x"] },
      PageAuthor.AI
    );
    expect(updated).toMatchObject({ live: true, rows: [["y"]], firstRow: 2 });
    const read = await getPageTable(claude, pageId, "t1");
    expect(read).toMatchObject({ live: true, rows: [["first"], ["y"]] });
    await until(() => editor.text().includes(">y<"));
    expect(editor.text()).not.toContain(">x<");
  });

  const set = (pageId: string, value: string) =>
    updatePageTableRow(
      claude,
      pageId,
      "t1",
      { row: 1, values: [value], expect: ["first"] },
      PageAuthor.AI
    );

  it("lets only one of two simultaneous changes of a cell through", async () => {
    const pageId = seed();
    const editor = await openPage(pageId);
    const results = await Promise.allSettled([
      set(pageId, "Yes"),
      set(pageId, "Yes"),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(
      results.find((result) => result.status === "rejected")
    ).toMatchObject({ reason: expect.any(TableConflictError) });
    await until(() => savedRows(pageId)[0]?.[0] === "Yes");
    expect(savedRows(pageId)).toEqual([["Yes"]]);
    expect(editor.text().match(/Yes/g)).toHaveLength(1);
    // The refusal did not leave the page's queue stuck.
    await appendPageTableRows(claude, pageId, "t1", [["after"]], PageAuthor.AI);
    await until(() => savedRows(pageId).length === 2);
  });

  it("moves on to the next write when one times out", async () => {
    const pageId = seed();
    await openPage(pageId);
    const good = process.env.COLLABORATION_INTERNAL_URL!;
    // Accepts the connection and then says nothing.
    const sockets: Socket[] = [];
    const silent = createServer((socket) => sockets.push(socket));
    await new Promise<void>((resolve) =>
      silent.listen(0, "127.0.0.1", resolve)
    );
    process.env.COLLABORATION_INTERNAL_URL = `ws://127.0.0.1:${
      (silent.address() as AddressInfo).port
    }`;
    const stuck = set(pageId, "stuck");
    const refused = expect(stuck).rejects.toBeInstanceOf(
      PageCollaborationActiveError
    );
    await until(() => sockets.length === 1);
    process.env.COLLABORATION_INTERNAL_URL = good;
    const next = set(pageId, "next");
    await refused;
    await expect(next).resolves.toMatchObject({ rows: [["next"]] });
    for (const socket of sockets) socket.destroy();
    silent.close();
  }, 20_000);

  it("keeps a typed table's columns from a closed write to a live edit", async () => {
    const pageId = seed();
    // Nobody has the page open yet: a plain saved write.
    const created = await createPageTable(
      claude,
      {
        pageId,
        columns: [
          { name: "Item" },
          { name: "State", type: "select", options: ["Open", "Done"] },
          { name: "Price", type: "number" },
        ],
        rows: [["Coat", "Open", 120]],
      },
      PageAuthor.AI
    );
    expect(created).toMatchObject({ live: false });
    const tableId = created!.tableId;
    const saved = () =>
      readTable(
        db.blocksOf(pageId).find((block) => block.id === tableId)!.content.json
      );

    const editor = await openPage(pageId);
    const columnsIn = () => {
      const root = pageEditorSchema.nodeFromJSON(
        yXmlFragmentToProsemirrorJSON(editor.fragment)
      );
      let found: ReturnType<typeof readTable>["columns"] = [];
      root.forEach((node) => {
        if (node.attrs.blockId === tableId) {
          found = readTable(node.toJSON()).columns;
        }
      });
      return found;
    };
    expect(columnsIn()).toEqual(created!.columns);

    // The person types, so the server saves the live document.
    const last = editor.fragment.length - 1;
    (editor.cell(last, 1, 0).get(0) as Y.XmlText).insert(4, "!");
    await until(() => saved().rows[0][0] === "Coat!");
    expect(saved().columns).toEqual(created!.columns);

    await appendPageTableRows(
      claude,
      pageId,
      tableId,
      [["Bag", "done", "2,5"]],
      PageAuthor.AI
    );
    await until(() => saved().rows.length === 2);
    expect(saved().columns).toEqual(created!.columns);
    expect(saved().rows[1]).toEqual(["Bag", "Done", "2.5"]);
    expect(columnsIn()).toEqual(created!.columns);
  });

  it("adds a new table at the end of the open page", async () => {
    const pageId = seed();
    const editor = await openPage(pageId);
    const created = await createPageTable(
      claude,
      { pageId, columns: [{ name: "Fresh" }], rows: [["row"]] },
      PageAuthor.AI
    );
    expect(created).toMatchObject({ live: true });
    await until(() => editor.fragment.length === 3);
    const added = editor.fragment.get(2) as Y.XmlElement;
    expect(added.getAttribute("blockId")).toBe(created!.tableId);
    await until(() =>
      db.blocksOf(pageId).some((block) => block.id === created!.tableId)
    );
  });

  it("changes nothing when a value is refused", async () => {
    const pageId = seed();
    const editor = await openPage(pageId);
    const before = editor.text();
    await expect(
      appendPageTableRows(
        claude,
        pageId,
        "t1",
        [["fine"], ["too", "many"]],
        PageAuthor.AI
      )
    ).rejects.toBeInstanceOf(TableInputError);
    expect(editor.text()).toBe(before);
  });

  it("keeps refusing when the live room cannot be reached", async () => {
    const pageId = seed();
    await openPage(pageId);
    // Nothing listens on port 1.
    process.env.COLLABORATION_INTERNAL_URL = "ws://127.0.0.1:1";
    await expect(
      appendPageTableRows(claude, pageId, "t1", [["x"]], PageAuthor.AI)
    ).rejects.toBeInstanceOf(PageCollaborationActiveError);
    // Reading falls back to the saved copy.
    await expect(getPageTable(claude, pageId, "t1")).resolves.toMatchObject({
      live: false,
      rows: [["first"]],
    });
  });

  it("never joins a private page for the AI", async () => {
    const pageId = seed({ isPrivate: true });
    const editor = await openPage(pageId);
    const before = editor.text();
    await expect(getPageTable(claude, pageId, "t1")).resolves.toBeNull();
    await expect(
      appendPageTableRows(claude, pageId, "t1", [["x"]], PageAuthor.AI)
    ).resolves.toBeNull();
    expect(editor.text()).toBe(before);
    expect(server.hocuspocus.getConnectionsCount()).toBe(1);
  });
});
