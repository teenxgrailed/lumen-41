/**
 * Tables inside pages, addressed by page id and the table's block id. Access,
 * private pages, page history and the collaboration lease are the page write
 * path's own rules; the edit itself is `table-data.ts`.
 *
 * Writes to a page nobody has open run under the page's write lock, so two
 * parallel appends both land. A page somebody has open is edited through its
 * live room (`table-live.ts`); when that is not possible the caller gets the
 * usual `PageCollaborationActiveError`.
 */
import {
  type PageActor,
  pageActorCanAccess,
  pageActorUserId,
} from "@/services/pages/page-model";
import { createPage, getPage } from "@/services/pages/page-service";
import {
  type PageBlockInput,
  PageCollaborationActiveError,
  hasLivePageSession,
  mutatePageBlocks,
} from "@/services/pages/page-write-path";
import {
  LiveTableUnavailableError,
  appendLiveTable,
  findLiveTable,
  liveTables,
  patchLiveTable,
  withLivePage,
} from "@/services/pages/table-live";
import {
  PageAccessRole,
  PageAuthor,
  PageBlockType,
  Prisma,
} from "@prisma/client";
import type { JSONContent } from "@tiptap/core";

import { newDate } from "@/lib/date-utils";
import {
  type TableColumnInput,
  TableNotFoundError,
  type TablePatch,
  type TableRowInput,
  applyPatch,
  buildTable,
  planAppend,
  planUpdate,
  readTable,
} from "@/lib/pages/table-data";
import { tableToXlsx } from "@/lib/pages/table-xlsx";
import { prisma } from "@/lib/prisma";
import { randomId } from "@/lib/uuid";

const MAX_PAGE_BLOCKS = 2_000;

type StoredBlock = { id: string; content: unknown };

function tableJson(block: StoredBlock): JSONContent | null {
  const content = block.content;
  if (!content || typeof content !== "object" || !("json" in content)) {
    return null;
  }
  const json = (content as { json?: JSONContent }).json;
  return json?.type === "table" ? json : null;
}

function savedTables(blocks: StoredBlock[]) {
  return blocks.flatMap((block) => {
    const json = tableJson(block);
    return json ? [{ id: block.id, json }] : [];
  });
}

/** The page's tables as they are now: from the live room when it is open. */
async function readPageTables(actor: PageActor, pageId: string) {
  const page = await getPage(actor, pageId);
  if (!page) return null;
  const saved = {
    title: page.title,
    contentRevision: page.contentRevision,
    live: false,
    tables: savedTables(page.blocks),
  };
  if (typeof actor === "string" || !(await hasLivePageSession(pageId))) {
    return saved;
  }
  try {
    const tables = await withLivePage(
      actor,
      pageId,
      (document) =>
        liveTables(document).map((json) => ({
          id: String(json.attrs?.blockId ?? ""),
          json,
        })),
      { write: false }
    );
    return tables ? { ...saved, live: true, tables } : saved;
  } catch (error) {
    // The saved copy is at most a few seconds behind: better than no answer.
    if (error instanceof LiveTableUnavailableError) return saved;
    throw error;
  }
}

export async function listPageTables(actor: PageActor, pageId: string) {
  const found = await readPageTables(actor, pageId);
  if (!found) return null;
  return {
    pageId,
    title: found.title,
    contentRevision: found.contentRevision,
    live: found.live,
    tables: found.tables.map(({ id, json }) => {
      const data = readTable(json);
      return { tableId: id, columns: data.columns, rowCount: data.rows.length };
    }),
  };
}

function view(
  pageId: string,
  tableId: string,
  json: JSONContent,
  contentRevision: number,
  live: boolean,
  range: { offset?: number; limit?: number } = {}
) {
  const data = readTable(json);
  const offset = range.offset ?? 0;
  const rows = data.rows.slice(offset, offset + (range.limit ?? 1000));
  return {
    pageId,
    tableId,
    contentRevision,
    live,
    columns: data.columns,
    rowCount: data.rows.length,
    /** The number of the first row below; rows count from 1. */
    firstRow: offset + 1,
    rows,
    ...(data.regular ? {} : { readOnly: "merged or missing cells" }),
  };
}

export type PageTableView = ReturnType<typeof view>;

export async function getPageTable(
  actor: PageActor,
  pageId: string,
  tableId: string,
  range: { offset?: number; limit?: number } = {}
) {
  const found = await readPageTables(actor, pageId);
  if (!found) return null;
  const table = found.tables.find((candidate) => candidate.id === tableId);
  if (!table) throw new TableNotFoundError();
  return view(
    pageId,
    tableId,
    table.json,
    found.contentRevision,
    found.live,
    range
  );
}

export async function exportPageTableXlsx(
  actor: PageActor,
  pageId: string,
  tableId: string
) {
  const found = await readPageTables(actor, pageId);
  if (!found) return null;
  const table = found.tables.find((candidate) => candidate.id === tableId);
  if (!table) throw new TableNotFoundError();
  return {
    title: found.title,
    file: tableToXlsx(readTable(table.json)),
  };
}

/**
 * Runs one edit on a page: on the saved blocks under the write lock, or in the
 * live room when the page is open. Returns null when the actor cannot edit it.
 */
async function editPage<T>(
  actor: PageActor,
  pageId: string,
  createdBy: PageAuthor,
  edit: {
    saved: (blocks: PageBlockInput[]) => {
      blocks: PageBlockInput[];
      result: T;
    };
    live: Parameters<typeof withLivePage<T>>[2];
  }
): Promise<{ result: T; contentRevision: number; live: boolean } | null> {
  if (!(await pageActorCanAccess(actor, pageId, PageAccessRole.EDITOR))) {
    return null;
  }
  let result!: T;
  try {
    const written = await mutatePageBlocks(
      actor,
      pageId,
      (current) => {
        const next = edit.saved(current);
        result = next.result;
        return next.blocks;
      },
      createdBy
    );
    return written
      ? { result, contentRevision: written.contentRevision, live: false }
      : null;
  } catch (error) {
    if (
      !(error instanceof PageCollaborationActiveError) ||
      typeof actor === "string"
    ) {
      throw error;
    }
    let liveResult: T | null;
    try {
      liveResult = await withLivePage(actor, pageId, edit.live, {
        write: true,
      });
    } catch (liveError) {
      if (liveError instanceof LiveTableUnavailableError) throw error;
      throw liveError;
    }
    if (liveResult === null) return null;
    const page = await prisma.page.findUnique({
      where: { id: pageId },
      select: { contentRevision: true },
    });
    return {
      result: liveResult,
      contentRevision: page?.contentRevision ?? 0,
      live: true,
    };
  }
}

const tableContent = (json: JSONContent): Prisma.InputJsonValue => ({
  json: JSON.parse(JSON.stringify(json)),
});

async function changeTable(
  actor: PageActor,
  pageId: string,
  tableId: string,
  createdBy: PageAuthor,
  plan: (table: JSONContent) => TablePatch
) {
  const edited = await editPage<JSONContent>(actor, pageId, createdBy, {
    saved: (blocks) => {
      const block = blocks.find((candidate) => candidate.id === tableId);
      const table = block && tableJson({ id: tableId, content: block.content });
      if (!table) throw new TableNotFoundError();
      const next = applyPatch(table, plan(table));
      return {
        blocks: blocks.map((candidate) =>
          candidate === block
            ? { ...candidate, content: tableContent(next) }
            : candidate
        ),
        result: next,
      };
    },
    live: (document) => {
      const table = findLiveTable(document, tableId);
      const patch = plan(table.json);
      patchLiveTable(table, patch);
      return applyPatch(table.json, patch);
    },
  });
  if (!edited) return null;
  return view(
    pageId,
    tableId,
    edited.result,
    edited.contentRevision,
    edited.live,
    // Answer with the end of a long table, where appended rows are.
    { offset: Math.max(0, readTable(edited.result).rows.length - 200) }
  );
}

export function appendPageTableRows(
  actor: PageActor,
  pageId: string,
  tableId: string,
  rows: TableRowInput[],
  createdBy: PageAuthor
) {
  return changeTable(actor, pageId, tableId, createdBy, (table) =>
    planAppend(table, rows)
  );
}

export async function updatePageTableRow(
  actor: PageActor,
  pageId: string,
  tableId: string,
  input: { row: number; values: TableRowInput; expect?: TableRowInput },
  createdBy: PageAuthor
) {
  const updated = await changeTable(
    actor,
    pageId,
    tableId,
    createdBy,
    (table) => planUpdate(table, input.row, input.values, input.expect)
  );
  if (!updated) return null;
  // Answer with the one row, not the whole table.
  const index = input.row - updated.firstRow;
  return index >= 0
    ? {
        ...updated,
        firstRow: input.row,
        rows: updated.rows.slice(index, index + 1),
      }
    : updated;
}

export interface NewTableInput {
  /** An existing page; without it a new page is made with `title`. */
  pageId?: string;
  title?: string;
  columns: TableColumnInput[];
  rows?: TableRowInput[];
}

/** Adds a table at the end of a page, or on a new page of its own. */
export async function createPageTable(
  actor: PageActor,
  input: NewTableInput,
  createdBy: PageAuthor
) {
  const tableId = randomId();
  // Everything is checked before a page is created or locked.
  const table = buildTable(input.columns, input.rows ?? [], tableId);
  const block = (position: number): PageBlockInput => ({
    id: tableId,
    parentBlockId: null,
    type: PageBlockType.TABLE,
    content: tableContent(table),
    position,
    createdBy,
  });

  if (!input.pageId) {
    const page = await createPage(actor, { title: input.title, createdBy });
    try {
      const written = await mutatePageBlocks(
        actor,
        page.id,
        () => [block(1024)],
        createdBy
      );
      if (!written) throw new Error("Page could not be written");
      return view(page.id, tableId, table, written.contentRevision, false);
    } catch (error) {
      // Do not leave an empty page behind.
      await prisma.page
        .update({
          where: { id: page.id, userId: pageActorUserId(actor) },
          data: { trashedAt: newDate() },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  const edited = await editPage<true>(actor, input.pageId, createdBy, {
    saved: (blocks) => ({
      blocks: [
        ...blocks,
        block(
          blocks.reduce((max, item) => Math.max(max, item.position), 0) + 1024
        ),
      ],
      result: true,
    }),
    live: (document) => {
      if (document.getXmlFragment("default").length >= MAX_PAGE_BLOCKS) {
        throw new Error("Page has too many blocks");
      }
      appendLiveTable(document, table);
      return true;
    },
  });
  return edited
    ? view(input.pageId, tableId, table, edited.contentRevision, edited.live)
    : null;
}
