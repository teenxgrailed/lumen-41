/**
 * Just enough of the database for the page write path and page reads: pages,
 * blocks, revisions and collaboration rows in memory, installed onto the
 * mocked `prisma`. Transactions run one at a time, standing in for the page's
 * advisory lock.
 */
import { buildTable } from "@/lib/pages/table-data";
import { prisma } from "@/lib/prisma";

/* eslint-disable @typescript-eslint/no-explicit-any */

// Jest runs a test in its own realm, but `structuredClone` comes from Node's:
// its arrays fail Yjs' constructor check, which cannot happen outside Jest.
global.structuredClone = <T>(value: T): T =>
  value === undefined ? value : JSON.parse(JSON.stringify(value));

interface Seed {
  id: string;
  parentId?: string | null;
  isPrivate?: boolean;
  userId?: string;
}

export function fakePagesDb(seeds: Seed[]) {
  const pages = new Map<string, any>();
  const blocks = new Map<string, any>();
  const states = new Map<string, any>();
  const sessions: { pageId: string; sessionId: string; expiresAt: Date }[] = [];
  const revisions: any[] = [];
  let created = 0;

  const newPage = (seed: Seed & { title?: string }) => ({
    parentId: null,
    isPrivate: false,
    userId: "user-1",
    workspaceId: "ws-1",
    title: seed.title ?? `Page ${seed.id}`,
    icon: null,
    trashedAt: null,
    contentRevision: 1,
    documentFormatVersion: 1,
    position: 1024,
    createdBy: "HUMAN",
    accessGrants: [],
    ...seed,
  });
  const addBlock = (pageId: string, block: any) =>
    blocks.set(block.id, {
      parentBlockId: null,
      createdBy: "HUMAN",
      ...block,
      pageId,
    });
  for (const seed of seeds) {
    pages.set(seed.id, newPage(seed));
    addBlock(seed.id, {
      id: `${seed.id}-p`,
      type: "PARAGRAPH",
      content: { json: { type: "paragraph" } },
      position: 1024,
    });
  }

  const blocksOf = (pageId: string) =>
    [...blocks.values()]
      .filter((block) => block.pageId === pageId)
      .sort((a, b) => a.position - b.position);

  const matches = (row: any, where: any = {}): boolean =>
    Object.entries(where).every(([key, value]: [string, any]) => {
      if (key === "AND") return value.every((w: any) => matches(row, w));
      if (key === "OR") return value.some((w: any) => matches(row, w));
      if (value === undefined) return true;
      if (value && typeof value === "object") {
        if ("in" in value) return value.in.includes(row[key]);
        if ("some" in value) {
          return (row[key] ?? []).some((item: any) =>
            matches(item, value.some)
          );
        }
        // Other relation filters are not modelled.
        return true;
      }
      return row[key] === value;
    });

  const detail = (page: any) =>
    page
      ? structuredClone({
          ...page,
          blocks: blocksOf(page.id),
          children: [],
          database: null,
          folder: null,
          tags: [],
        })
      : null;
  const find = (where: any) =>
    [...pages.values()].find((page) => matches(page, where));

  const client: any = {
    $queryRaw: async () => [],
    page: {
      findFirst: async ({ where }: any) => detail(find(where)),
      findUnique: async ({ where }: any) => detail(find(where)),
      findMany: async ({ where }: any) =>
        [...pages.values()].filter((page) => matches(page, where)).map(detail),
      create: async ({ data }: any) => {
        const id = `new-${(created += 1)}`;
        const { blocks: nested, ...rest } = data;
        pages.set(id, newPage({ ...rest, id }));
        addBlock(id, { ...nested.create, id: `${id}-p` });
        return detail(pages.get(id));
      },
      update: async ({ where, data }: any) => {
        const page = pages.get(where.id);
        const { contentRevision, ...rest } = data;
        Object.assign(page, rest);
        if (contentRevision) {
          page.contentRevision += contentRevision.increment;
        }
        return detail(page);
      },
    },
    pageBlock: {
      count: async () => 0,
      updateMany: async () => ({ count: 0 }),
      update: async () => ({}),
      deleteMany: async ({ where }: any) => {
        const keep: string[] = where.id?.notIn ?? [];
        for (const block of blocksOf(where.pageId)) {
          if (!keep.includes(block.id)) blocks.delete(block.id);
        }
        return {};
      },
      upsert: async ({ where, update, create }: any) => {
        const existing = blocks.get(where.id);
        if (existing) Object.assign(existing, update);
        else addBlock(create.pageId, create);
        return {};
      },
    },
    pageRevision: {
      create: async ({ data }: any) => revisions.push(data),
    },
    workspaceMember: {
      findUnique: async () => ({ role: "OWNER" }),
    },
    pageCollaborationState: {
      findUnique: async ({ where }: any) => states.get(where.pageId) ?? null,
      upsert: async ({ where, create }: any) =>
        states.set(where.pageId, { state: create.state }),
      create: async ({ data }: any) => {
        states.set(data.pageId, { state: data.state });
        return { state: data.state };
      },
    },
    pageCollaborationSession: {
      count: async ({ where }: any) =>
        sessions.filter((session) => session.pageId === where.pageId).length,
      deleteMany: async ({ where }: any) => {
        for (let i = sessions.length - 1; i >= 0; i -= 1) {
          const session = sessions[i];
          if (session.pageId !== where.pageId) continue;
          if (where.sessionId?.in.includes(session.sessionId)) {
            sessions.splice(i, 1);
          }
        }
        return {};
      },
      findUnique: async ({ where }: any) =>
        sessions.find(
          (s) =>
            s.pageId === where.pageId_sessionId.pageId &&
            s.sessionId === where.pageId_sessionId.sessionId
        ) ?? null,
      upsert: async ({ create }: any) => sessions.push(create),
      updateMany: async () => ({ count: 1 }),
    },
  };

  let queue: Promise<unknown> = Promise.resolve();
  client.$transaction = (work: any) => {
    const next = queue.then(() => work(client));
    queue = next.catch(() => undefined);
    return next;
  };
  Object.assign(prisma as any, client);

  return {
    revisions,
    sessions,
    states,
    blocksOf,
    page: (id: string) => pages.get(id),
    /** A one-column table already saved on a page. */
    addTable(pageId: string, id: string, rows: string[][]) {
      addBlock(pageId, {
        id,
        type: "TABLE",
        content: { json: buildTable([{ name: "A" }], rows, id) },
        position: 2048,
      });
    },
  };
}

export type FakeDb = ReturnType<typeof fakePagesDb>;
