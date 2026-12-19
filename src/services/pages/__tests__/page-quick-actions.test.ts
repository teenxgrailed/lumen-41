import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

import { duplicatePage, listPages, markPageViewed } from "../page-service";
import { writePageBlocks } from "../page-write-path";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    page: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    pageView: { upsert: jest.fn() },
    project: { findFirst: jest.fn().mockResolvedValue({ id: "project-1" }) },
  },
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));
jest.mock("@/services/pages/ai-notes-visibility", () => ({
  aiNotesHiddenFor: jest.fn().mockResolvedValue(false),
  withoutAiCreated: jest.fn((rows: unknown) => rows),
}));
jest.mock("@/services/pages/page-preview-service", () => ({
  loadPagePreviews: jest.fn().mockResolvedValue(new Map()),
}));
jest.mock("@/services/pages/page-write-path", () => ({
  writePageBlocks: jest.fn().mockResolvedValue({ id: "copy-1" }),
}));
const mockRefusal = jest.fn();
jest.mock("@/lib/pages/pro-style-gate", () => ({
  proStyleRefusal: (...args: unknown[]) => mockRefusal(...args),
}));

const at = (iso: string) => new Date(iso);

function listRow(
  id: string,
  title: string,
  extra: Partial<Record<string, unknown>> = {}
) {
  return {
    id,
    userId: "user-1",
    title,
    parentId: null,
    icon: null,
    isPrivate: false,
    isFavorite: false,
    folderId: null,
    folder: null,
    tags: [],
    createdBy: "HUMAN",
    position: 1024,
    createdAt: at("2026-01-01T00:00:00Z"),
    updatedAt: at("2026-01-01T00:00:00Z"),
    coverUrl: null,
    projectId: null,
    style: null,
    trashedAt: null,
    database: null,
    accessGrants: [],
    ...extra,
  };
}

async function ids(options?: Parameters<typeof listPages>[1]) {
  return (await listPages("user-1", options)).map((p) => p.id);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockRefusal.mockResolvedValue(null);
});

describe("listPages viewedAt and sort", () => {
  const rows = [
    listRow("a", "Bravo", {
      position: 3072,
      createdAt: at("2026-01-01T00:00:00Z"),
      updatedAt: at("2026-03-01T00:00:00Z"),
    }),
    listRow("b", "alpha", {
      position: 1024,
      createdAt: at("2026-02-01T00:00:00Z"),
      updatedAt: at("2026-01-15T00:00:00Z"),
    }),
    listRow("c", "Charlie", {
      position: 2048,
      createdAt: at("2026-03-01T00:00:00Z"),
      updatedAt: at("2026-02-10T00:00:00Z"),
    }),
  ];
  beforeEach(() => {
    // Only "b" was opened by the caller; the query returns just their view.
    jest.mocked(prisma.page.findMany).mockResolvedValue(
      rows.map((row) => ({
        ...row,
        views: row.id === "b" ? [{ viewedAt: at("2026-04-01T00:00:00Z") }] : [],
      })) as never
    );
  });

  it("returns the caller's own viewedAt on every page, null when never opened", async () => {
    const pages = await listPages("user-1");
    expect(pages.find((p) => p.id === "b")?.viewedAt).toEqual(
      at("2026-04-01T00:00:00Z")
    );
    expect(pages.find((p) => p.id === "a")?.viewedAt).toBeNull();
    // The view is selected with the pages, for the caller only.
    expect(
      jest.mocked(prisma.page.findMany).mock.calls[0][0]?.select
    ).toMatchObject({
      views: { where: { userId: "user-1" }, select: { viewedAt: true } },
    });
  });

  it("keeps today's order when no sort is given", async () => {
    expect(await ids()).toEqual(["a", "b", "c"]);
    expect(jest.mocked(prisma.page.findMany).mock.calls[0][0]).toMatchObject({
      orderBy: [
        { isFavorite: "desc" },
        { position: "asc" },
        { updatedAt: "desc" },
      ],
    });
  });

  it.each([
    ["updated", undefined, ["a", "c", "b"]],
    ["updated", "asc", ["b", "c", "a"]],
    ["created", undefined, ["c", "b", "a"]],
    ["title", undefined, ["b", "a", "c"]],
    ["title", "desc", ["c", "a", "b"]],
    // b was opened last; a and c fall back to their own edit time.
    ["viewed", undefined, ["b", "a", "c"]],
    ["manual", undefined, ["b", "c", "a"]],
    ["manual", "desc", ["a", "c", "b"]],
  ] as const)("sort=%s dir=%s", async (sort, dir, expected) => {
    expect(await ids({ sort, dir })).toEqual(expected);
  });

  it("breaks manual ties on createdAt", async () => {
    jest
      .mocked(prisma.page.findMany)
      .mockResolvedValue([
        listRow("x", "X", { createdAt: at("2026-05-01T00:00:00Z") }),
        listRow("y", "Y", { createdAt: at("2026-04-01T00:00:00Z") }),
      ] as never);
    expect(await ids({ sort: "manual" })).toEqual(["y", "x"]);
  });
});

describe("markPageViewed", () => {
  it("upserts the caller's view of the page", async () => {
    await markPageViewed("user-1", "page-1");
    expect(prisma.pageView.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_pageId: { userId: "user-1", pageId: "page-1" } },
        create: expect.objectContaining({ userId: "user-1", pageId: "page-1" }),
      })
    );
  });

  it("never throws: a failed write is logged as a warning", async () => {
    jest.mocked(prisma.pageView.upsert).mockRejectedValueOnce(new Error("db"));
    await expect(markPageViewed("user-1", "page-1")).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
  });
});

describe("duplicatePage", () => {
  const source = {
    id: "src",
    title: "Plan",
    icon: "📝",
    parentId: "parent-1",
    projectId: "project-1",
    coverUrl: "https://example.test/cover.png",
    style: { accent: "blue" },
    documentFormatVersion: 1,
    blocks: [
      {
        id: "b2",
        type: "PARAGRAPH",
        content: { text: "second" },
        position: 2048,
        parentBlockId: null,
      },
      {
        id: "b1",
        type: "TASK_LIST",
        content: { attrs: { taskId: "t1", checked: true } },
        position: 1024,
        parentBlockId: null,
      },
      {
        id: "child",
        type: "PARAGRAPH",
        content: { text: "nested" },
        position: 3072,
        parentBlockId: "b1",
      },
    ],
  };
  const created = { id: "copy-1", contentRevision: 0 };

  beforeEach(() => {
    // getPage(source), parent access, last sibling, then getPage(copy)
    jest.mocked(prisma.page.findFirst).mockImplementation((async (args: {
      where: { id?: string };
      select?: unknown;
    }) => {
      if (args.where.id === "src") return source;
      if (args.where.id === "copy-1")
        return { ...created, title: "Copy of Plan" };
      if (args.where.id === "parent-1") return { id: "parent-1" };
      return null; // last sibling
    }) as never);
    jest.mocked(prisma.page.create).mockResolvedValue(created as never);
    jest.mocked(prisma.page.update).mockResolvedValue({} as never);
  });

  it("copies title, icon, parent, project, style, cover and the body blocks", async () => {
    const copy = await duplicatePage("user-1", "src");
    expect(copy?.id).toBe("copy-1");
    expect(jest.mocked(prisma.page.create).mock.calls[0][0].data).toMatchObject(
      {
        title: "Copy of Plan",
        icon: "📝",
        parentId: "parent-1",
        projectId: "project-1",
        style: { accent: "blue" },
      }
    );
    const [, pageId, blocks] = jest.mocked(writePageBlocks).mock.calls[0];
    expect(pageId).toBe("copy-1");
    // top-level only, in reading order, fresh positions, task identity dropped
    expect(blocks).toEqual([
      expect.objectContaining({
        type: "TASK_LIST",
        content: { attrs: { checked: true } },
        position: 1024,
      }),
      expect.objectContaining({
        type: "PARAGRAPH",
        content: { text: "second" },
        position: 2048,
      }),
    ]);
    expect(prisma.page.update).toHaveBeenCalledWith({
      where: { id: "copy-1" },
      data: { coverUrl: "https://example.test/cover.png" },
    });
  });

  it("keeps a Private page's copy Private", async () => {
    const plain = source;
    jest.mocked(prisma.page.findFirst).mockImplementation((async (args: {
      where: { id?: string };
    }) => {
      if (args.where.id === "src") return { ...plain, isPrivate: true };
      if (args.where.id === "copy-1") return created;
      if (args.where.id === "parent-1") return { id: "parent-1" };
      return null;
    }) as never);
    await duplicatePage("user-1", "src");
    expect(jest.mocked(prisma.page.create).mock.calls[0][0].data).toMatchObject(
      { isPrivate: true }
    );
  });

  it("drops the style when the Pro gate refuses it", async () => {
    mockRefusal.mockResolvedValue({ status: 403 });
    await duplicatePage("user-1", "src");
    expect(
      jest.mocked(prisma.page.create).mock.calls[0][0].data
    ).not.toHaveProperty("style");
  });

  it("returns null for a page that is missing or out of reach", async () => {
    expect(await duplicatePage("user-1", "nope")).toBeNull();
    expect(prisma.page.create).not.toHaveBeenCalled();
  });

  it("trashes the half-made copy when writing the body fails", async () => {
    jest.mocked(writePageBlocks).mockRejectedValueOnce(new Error("boom"));
    await expect(duplicatePage("user-1", "src")).rejects.toThrow("boom");
    expect(prisma.page.update).toHaveBeenCalledWith({
      where: { id: "copy-1" },
      data: { trashedAt: expect.any(Date) },
    });
  });
});
