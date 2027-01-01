/**
 * @jest-environment node
 *
 * An editor that stays open while its session ends, against the real
 * collaboration server. Only the database and the workspace lookup are fakes.
 */
import { createCollaborationServer } from "@/collaboration/server";
import { fakePagesDb } from "@/services/pages/__tests__/fake-pages";
import { issuePageCollaborationToken } from "@/services/pages/page-collaboration-token";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import { resolveWorkspaceAccess } from "@/lib/auth/workspace-auth";
import { Yjs as Y } from "@/lib/collaboration/yjs";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/lib/auth/workspace-auth", () => ({
  ...jest.requireActual("@/lib/auth/workspace-auth"),
  resolveWorkspaceAccess: jest.fn(),
}));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

const workspace = {
  enabled: true,
  workspaceId: "ws-1",
  workspaceKind: WorkspaceKind.PERSONAL,
  role: WorkspaceRole.OWNER,
  dataScope: { mode: "workspace" as const, workspaceId: "ws-1" },
};
const account = { isActive: true, sessionVersion: 3 };
let server: ReturnType<typeof createCollaborationServer>;
const open: HocuspocusProvider[] = [];

async function openPage(sessionVersion: number | null) {
  const issued = await issuePageCollaborationToken(
    { userId: "user-1", workspace },
    "plan",
    sessionVersion
  );
  const document = new Y.Doc();
  let closed = false;
  await new Promise<void>((resolve, reject) => {
    open.push(
      new HocuspocusProvider({
        url: `ws://127.0.0.1:${server.address.port}`,
        name: "page:v2:plan",
        document,
        token: issued!.token,
        awareness: null,
        onSynced: () => resolve(),
        onAuthenticationFailed: () => reject(new Error("refused")),
        onClose: () => {
          closed = true;
        },
      })
    );
  });
  return { document, isClosed: () => closed };
}

const type = (document: Y.Doc, text: string) =>
  document.getText("probe").insert(0, text);
const onServer = () =>
  server.hocuspocus.documents.get("page:v2:plan")?.getText("probe").toString();
async function until(check: () => boolean) {
  const end = Date.now() + 4_000;
  while (!check()) {
    if (Date.now() > end) throw new Error("condition never held");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

beforeAll(async () => {
  process.env.COLLABORATION_SECRET = "test-secret";
  server = createCollaborationServer({
    address: "127.0.0.1",
    port: 0,
    useRedis: false,
    authorizationRecheckIntervalMs: 50,
  });
  await server.listen();
});
afterAll(async () => {
  await server.destroy();
});
beforeEach(() => {
  account.isActive = true;
  account.sessionVersion = 3;
  fakePagesDb([{ id: "plan" }]);
  Object.assign(prisma, { user: { findUnique: async () => ({ ...account }) } });
  jest.mocked(resolveWorkspaceAccess).mockResolvedValue(workspace);
});
afterEach(async () => {
  for (const provider of open.splice(0)) provider.destroy();
  await until(() => server.hocuspocus.getDocumentsCount() === 0);
});

describe("a page left open when its session ends", () => {
  it("is live while the session is", async () => {
    const editor = await openPage(3);
    type(editor.document, "hello");
    await until(() => onServer() === "hello");
    expect(editor.isClosed()).toBe(false);
  });

  it("closes without another word from it, and a new session still works", async () => {
    const old = await openPage(3);
    account.sessionVersion = 4;
    await until(old.isClosed);

    const current = await openPage(4);
    type(current.document, "new");
    await until(() => onServer() === "new");
    expect(old.document.getText("probe").toString()).toBe("");
  });

  it("refuses a token of a session that has ended, or of a disabled account", async () => {
    await expect(openPage(2)).rejects.toThrow("refused");
    account.isActive = false;
    await expect(openPage(3)).rejects.toThrow("refused");
  });

  it("keeps the server's own edits, which come from no session", async () => {
    const editor = await openPage(null);
    type(editor.document, "tool");
    await until(() => onServer() === "tool");
  });
});
