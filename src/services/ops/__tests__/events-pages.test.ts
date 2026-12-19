import {
  appendPageBlocks,
  createPage,
  getPage,
  restorePage,
  updatePage,
} from "@/services/pages/page-service";
import { writePageBlocks } from "@/services/pages/page-write-path";
import { WorkspaceRole } from "@prisma/client";

import { publishRealtimeEvent } from "@/lib/realtime/publish";

import { OpError, runOp, undoAction } from "..";
import { createFakePrisma } from "./fake-prisma";
import { OWNER_ID, WORKSPACE_ID, access, opts } from "./harness";

const mockState = { db: createFakePrisma() };

jest.mock("@/lib/prisma", () => ({
  get prisma() {
    return mockState.db.client;
  },
}));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEvent: jest.fn(),
}));
jest.mock("@/lib/entitlements", () => ({ getPlan: jest.fn() }));
jest.mock("@/lib/flexible-hours-guard-server", () => ({
  isPlacementBlocked: jest.fn().mockResolvedValue(false),
}));
jest.mock("@/services/scheduling/TaskSchedulingService", () => ({
  scheduleAllTasksForUser: jest.fn(),
  scheduleAllTasksForUserDetailed: jest.fn(),
}));
jest.mock("@/services/pages/page-service", () => ({
  appendPageBlocks: jest.fn(),
  createPage: jest.fn(),
  getPage: jest.fn(),
  restorePage: jest.fn(),
  updatePage: jest.fn(),
}));
jest.mock("@/services/pages/page-write-path", () => ({
  ...jest.requireActual("@/services/pages/page-write-path"),
  writePageBlocks: jest.fn(),
}));
jest.mock("@/lib/auth/workspace-auth", () => {
  const actual = jest.requireActual("@/lib/auth/workspace-auth");
  return { ...actual, resolveWorkspaceAccess: jest.fn() };
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
const workspaceAuth = require("@/lib/auth/workspace-auth");

let db = mockState.db;

beforeEach(() => {
  jest.clearAllMocks();
  mockState.db = createFakePrisma();
  db = mockState.db;
  workspaceAuth.resolveWorkspaceAccess.mockImplementation(
    async ({ requestedWorkspaceId }: { requestedWorkspaceId?: string }) =>
      access(WorkspaceRole.OWNER, requestedWorkspaceId ?? WORKSPACE_ID)
  );
});

async function seedFeed(type = "LOCAL", userId = OWNER_ID) {
  return db.seed("calendarFeed", { userId, type, enabled: true });
}

function eventRow(id: string) {
  return db.tables.calendarEvent.find((row) => row.id === id)!;
}

const START = "2026-10-20T09:00:00.000Z";
const END = "2026-10-20T10:00:00.000Z";

describe("event ops", () => {
  it("event.create is undone by removing the event from the calendar", async () => {
    await seedFeed();
    const created = await runOp<{ event: { id: string } }>(
      "event.create",
      { title: "Dentist", start: START, end: END },
      opts()
    );
    const id = created.result.event.id;
    expect(eventRow(id).archivedAt).toBeNull();
    expect(created.undoable).toBe(true);
    expect(publishRealtimeEvent).toHaveBeenCalledWith(
      OWNER_ID,
      "calendar-updated"
    );

    const undone = await undoAction(created.actionId!, OWNER_ID);
    expect(undone.status).toBe("undone");
    expect(eventRow(id).archivedAt).not.toBeNull();
  });

  it("event.update writes the previous values back on undo", async () => {
    const feed = await seedFeed();
    const event = await db.seed("calendarEvent", {
      feedId: feed.id,
      title: "Standup",
      start: new Date(START),
      end: new Date(END),
    });
    const moved = await runOp(
      "event.update",
      {
        eventId: event.id,
        title: "Standup (moved)",
        start: "2026-10-21T09:00:00.000Z",
        end: "2026-10-21T09:30:00.000Z",
      },
      opts()
    );
    expect(eventRow(event.id).title).toBe("Standup (moved)");

    expect((await undoAction(moved.actionId!, OWNER_ID)).status).toBe("undone");
    const back = eventRow(event.id);
    expect(back.title).toBe("Standup");
    expect((back.start as Date).toISOString()).toBe(START);
    expect((back.end as Date).toISOString()).toBe(END);
  });

  it("event.update refuses an end before the start", async () => {
    const feed = await seedFeed();
    const event = await db.seed("calendarEvent", {
      feedId: feed.id,
      title: "Call",
      start: new Date(START),
      end: new Date(END),
    });
    await expect(
      runOp(
        "event.update",
        { eventId: event.id, end: "2026-10-20T08:00:00.000Z" },
        opts()
      )
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("event.delete keeps the event so undo brings it back", async () => {
    const feed = await seedFeed();
    const event = await db.seed("calendarEvent", {
      feedId: feed.id,
      title: "Lunch",
      start: new Date(START),
      end: new Date(END),
    });
    const deleted = await runOp("event.delete", { eventId: event.id }, opts());
    expect(eventRow(event.id).archivedAt).not.toBeNull();

    expect((await undoAction(deleted.actionId!, OWNER_ID)).status).toBe(
      "undone"
    );
    expect(eventRow(event.id).archivedAt).toBeNull();
  });

  it("refuses to change a synced provider event", async () => {
    const feed = await seedFeed("GOOGLE");
    const event = await db.seed("calendarEvent", {
      feedId: feed.id,
      title: "Synced",
      start: new Date(START),
      end: new Date(END),
    });
    await expect(
      runOp("event.delete", { eventId: event.id }, opts())
    ).rejects.toMatchObject({ code: "UNSUPPORTED" });
  });

  it("does not reach another person's event", async () => {
    const feed = await seedFeed("LOCAL", "someone-else");
    const event = await db.seed("calendarEvent", {
      feedId: feed.id,
      title: "Private",
      start: new Date(START),
      end: new Date(END),
    });
    await expect(
      runOp("event.delete", { eventId: event.id }, opts())
    ).rejects.toBeInstanceOf(OpError);
  });
});

describe("page ops", () => {
  async function seedPage() {
    return (await db.seed("page", {
      title: "Notes",
      contentRevision: 0,
      documentFormatVersion: 1,
      blocks: [],
    })) as Record<string, unknown> & { id: string; updatedAt: Date };
  }

  it("page.create is undone by moving the page to Trash", async () => {
    const page = await seedPage();
    jest.mocked(createPage).mockResolvedValue(page as never);
    jest.mocked(updatePage).mockResolvedValue(page as never);

    const created = await runOp<{ page: { id: string; href: string } }>(
      "page.create",
      { title: "Trip plan" },
      opts()
    );
    expect(created.result.page.href).toBe(`/pages/${page.id}`);
    expect(publishRealtimeEvent).toHaveBeenCalledWith(OWNER_ID, "docs-updated");
    expect(jest.mocked(createPage).mock.calls[0][1]).toMatchObject({
      title: "Trip plan",
      createdBy: "AI",
    });

    const undone = await undoAction(created.actionId!, OWNER_ID);
    expect(undone.status).toBe("undone");
    expect(jest.mocked(updatePage)).toHaveBeenCalledWith(
      expect.anything(),
      page.id,
      { trashed: true }
    );
  });

  it("page.append is undone by removing exactly the appended blocks", async () => {
    const page = await seedPage();
    const old = { id: "b-old", position: 1024, parentBlockId: null };
    const added = { id: "b-new", position: 2048, parentBlockId: null };
    const block = (b: { id: string; position: number }) => ({
      ...b,
      type: "PARAGRAPH",
      content: { text: b.id },
      createdBy: "HUMAN",
      parentBlockId: null,
    });
    jest
      .mocked(getPage)
      .mockResolvedValueOnce({
        ...page,
        blocks: [block(old)],
        documentFormatVersion: 1,
        contentRevision: 3,
      } as never)
      .mockResolvedValueOnce({
        ...page,
        blocks: [block(old), block(added)],
        documentFormatVersion: 1,
        contentRevision: 4,
      } as never);
    jest.mocked(appendPageBlocks).mockResolvedValue({
      ...page,
      blocks: [block(old), block(added)],
    } as never);
    jest
      .mocked(writePageBlocks)
      .mockResolvedValue({ ...page, blocks: [block(old)] } as never);

    const appended = await runOp(
      "page.append",
      { pageId: page.id, text: "Remember the passport" },
      opts()
    );
    expect(appended.undoable).toBe(true);

    const undone = await undoAction(appended.actionId!, OWNER_ID);
    expect(undone.status).toBe("undone");
    const kept = jest.mocked(writePageBlocks).mock.calls[0][2];
    expect(kept.map((b) => b.id)).toEqual(["b-old"]);
  });

  it("page.append reports a page it cannot edit", async () => {
    jest.mocked(getPage).mockResolvedValue(null as never);
    await expect(
      runOp("page.append", { pageId: "nope", text: "x" }, opts())
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("the agent and MCP act on pages as AI actors, and say why a page is out of reach", async () => {
    jest.mocked(getPage).mockResolvedValue(null as never);
    for (const actor of ["agent", "mcp"] as const) {
      jest.mocked(getPage).mockClear();
      await expect(
        runOp(
          "page.append",
          { pageId: "private-one", text: "x" },
          { ...opts(), actor }
        )
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
        message: expect.stringMatching(/private/),
      });
      expect(jest.mocked(getPage).mock.calls[0][0]).toMatchObject({
        userId: OWNER_ID,
        ai: true,
      });
    }
  });

  it("a person's own page writes are not held to the AI boundary", async () => {
    jest.mocked(getPage).mockResolvedValue(null as never);
    await expect(
      runOp(
        "page.append",
        { pageId: "mine", text: "x" },
        { ...opts(), actor: "user" }
      )
    ).rejects.toMatchObject({
      message: "Page not found, or you cannot edit it",
    });
    expect(jest.mocked(getPage).mock.calls[0][0]).toMatchObject({ ai: false });
  });

  it("page.update changes the fields and undo puts the old values back", async () => {
    const page = await seedPage();
    const before = {
      ...page,
      title: "Notes",
      icon: "📝",
      isFavorite: false,
      projectId: null,
      position: 1024,
    };
    jest.mocked(getPage).mockResolvedValue(before as never);
    jest.mocked(updatePage).mockResolvedValue({
      ...before,
      title: "Trip",
      isFavorite: true,
    } as never);

    const changed = await runOp<{ page: { title: string } }>(
      "page.update",
      { pageId: page.id, title: "Trip", pinned: true },
      opts()
    );
    expect(changed.result.page.title).toBe("Trip");
    expect(jest.mocked(updatePage).mock.calls[0]).toMatchObject([
      { ai: true },
      page.id,
      { title: "Trip", isFavorite: true },
    ]);
    expect(publishRealtimeEvent).toHaveBeenCalledWith(OWNER_ID, "docs-updated");

    jest.mocked(updatePage).mockClear();
    jest.mocked(updatePage).mockResolvedValue(before as never);
    expect((await undoAction(changed.actionId!, OWNER_ID)).status).toBe(
      "undone"
    );
    expect(jest.mocked(updatePage)).toHaveBeenCalledWith(
      expect.anything(),
      page.id,
      expect.objectContaining({ title: "Notes", isFavorite: false })
    );
  });

  it("page.update clears the icon and the project with null", async () => {
    const page = await seedPage();
    jest.mocked(getPage).mockResolvedValue({ ...page, title: "N" } as never);
    jest.mocked(updatePage).mockResolvedValue(page as never);
    await runOp(
      "page.update",
      { pageId: page.id, icon: null, projectId: null },
      opts()
    );
    expect(jest.mocked(updatePage).mock.calls[0][2]).toMatchObject({
      icon: null,
      projectId: null,
    });
  });

  it("page.update needs a field, and refuses a page out of reach or a foreign project", async () => {
    await expect(
      runOp("page.update", { pageId: "p" }, opts())
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    jest.mocked(getPage).mockResolvedValue(null as never);
    await expect(
      runOp("page.update", { pageId: "private-one", title: "x" }, opts())
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: expect.stringMatching(/private/),
    });

    jest.mocked(getPage).mockResolvedValue({ id: "p", title: "N" } as never);
    jest.mocked(updatePage).mockRejectedValue(new Error("Project not found"));
    await expect(
      runOp("page.update", { pageId: "p", projectId: "other" }, opts())
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Project not found",
    });
  });

  it("page.restore brings a trashed page back and undo trashes it again", async () => {
    const page = await seedPage();
    db.tables.page.find((row) => row.id === page.id)!.trashedAt = new Date();
    jest.mocked(restorePage).mockResolvedValue(page as never);
    jest.mocked(updatePage).mockResolvedValue(page as never);

    const restored = await runOp<{ changed: boolean }>(
      "page.restore",
      { pageId: page.id },
      opts()
    );
    expect(restored.result.changed).toBe(true);
    expect(jest.mocked(restorePage).mock.calls[0][0]).toMatchObject({
      ai: true,
    });
    expect((await undoAction(restored.actionId!, OWNER_ID)).status).toBe(
      "undone"
    );
    expect(jest.mocked(updatePage)).toHaveBeenCalledWith(
      expect.anything(),
      page.id,
      { trashed: true }
    );
  });

  it("undo of a restore files the page under its trashed parent again", async () => {
    const parent = await seedPage();
    const page = await seedPage();
    const parentRow = db.tables.page.find((row) => row.id === parent.id)!;
    const row = db.tables.page.find((r) => r.id === page.id)!;
    parentRow.trashedAt = new Date();
    row.trashedAt = new Date();
    row.parentId = parent.id;
    // The service brings it back at the top level: its parent is in Trash.
    jest.mocked(restorePage).mockImplementation(async () => {
      row.trashedAt = null;
      row.parentId = null;
      return { ...row } as never;
    });
    jest.mocked(updatePage).mockImplementation(async () => {
      row.trashedAt = new Date();
      return { ...row } as never;
    });

    const restored = await runOp("page.restore", { pageId: page.id }, opts());
    expect((await undoAction(restored.actionId!, OWNER_ID)).status).toBe(
      "undone"
    );
    expect(row.trashedAt).not.toBeNull();
    expect(row.parentId).toBe(parent.id);
  });

  it("page.restore reports a page it cannot restore", async () => {
    jest.mocked(restorePage).mockResolvedValue(null as never);
    await expect(
      runOp("page.restore", { pageId: "nope" }, opts())
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("page.update and page.restore run inside needt_bulk (batch.run)", async () => {
    const page = await seedPage();
    jest.mocked(getPage).mockResolvedValue({ ...page, title: "N" } as never);
    jest.mocked(updatePage).mockResolvedValue(page as never);
    jest.mocked(restorePage).mockResolvedValue(page as never);
    const out = await runOp<{ applied?: number; steps?: unknown[] }>(
      "batch.run",
      {
        operations: [
          { op: "page.update", input: { pageId: page.id, pinned: true } },
          { op: "page.restore", input: { pageId: page.id } },
        ],
        onError: "abort",
      },
      opts()
    );
    expect(out.undoable).toBe(true);
    expect(jest.mocked(updatePage)).toHaveBeenCalledWith(
      expect.anything(),
      page.id,
      expect.objectContaining({ isFavorite: true })
    );
    expect(jest.mocked(restorePage)).toHaveBeenCalled();
  });

  it("page.create under a private page is refused for the agent", async () => {
    jest
      .mocked(createPage)
      .mockRejectedValue(new Error("Parent page not found"));
    await expect(
      runOp("page.create", { title: "Child", parentId: "daily-note" }, opts())
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: expect.stringMatching(/private/),
    });
    expect(jest.mocked(createPage).mock.calls[0][0]).toMatchObject({
      ai: true,
    });
  });
});
