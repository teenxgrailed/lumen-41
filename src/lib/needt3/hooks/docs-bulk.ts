"use client";

import type { QueryClient } from "@tanstack/react-query";

import { newDate } from "@/lib/date-utils";
import type { V3Doc } from "@/lib/needt3/map";
import { qk } from "@/lib/needt3/query-keys";

import {
  findListItem,
  patchListItem,
  sendJson,
  useUndoableMutation,
} from "./core";

const DOCS = qk.docs();

/** One call of `POST /api/pages/bulk`. */
export type BulkDocOp =
  | { action: "pin" | "unpin" | "trash" | "restore"; ids: string[] }
  | { action: "move"; ids: string[]; projectId: string | null }
  | { action: "reorder"; ids: string[]; positions: Record<string, number> };

export interface BulkDocsVars {
  ops: BulkDocOp[];
}

export interface BulkDocsResult {
  updated: string[];
  failed: { id: string; error: string }[];
}

/** The route takes at most 100 ids a call. */
const CHUNK = 100;

function chunks(op: BulkDocOp): BulkDocOp[] {
  if (op.ids.length <= CHUNK) return [op];
  const out: BulkDocOp[] = [];
  for (let i = 0; i < op.ids.length; i += CHUNK) {
    const ids = op.ids.slice(i, i + CHUNK);
    out.push(
      op.action === "reorder"
        ? {
            ...op,
            ids,
            positions: Object.fromEntries(
              ids.map((id) => [id, op.positions[id]])
            ),
          }
        : { ...op, ids }
    );
  }
  return out;
}

/**
 * Sends every chunk, one after another. A chunk that fails counts its
 * documents as failed and the rest still go: the earlier chunks are already
 * written, so the change must not be rolled back to the old cache (the
 * success path refetches the list instead). Only when nothing at all was
 * written does it throw, which reverts the optimistic change.
 */
export async function sendChunks(
  ops: BulkDocOp[],
  send: (op: BulkDocOp) => Promise<BulkDocsResult | null | undefined>
): Promise<BulkDocsResult> {
  const out: BulkDocsResult = { updated: [], failed: [] };
  let firstError: unknown = null;
  for (const op of ops.flatMap(chunks)) {
    try {
      const r = await send(op);
      out.updated.push(...(r?.updated ?? []));
      out.failed.push(...(r?.failed ?? []));
    } catch (error) {
      firstError ??= error;
      const message = error instanceof Error ? error.message : String(error);
      out.failed.push(...op.ids.map((id) => ({ id, error: message })));
    }
  }
  if (firstError && !out.updated.length) throw firstError;
  return out;
}

const docOf = (qc: QueryClient, id: string) =>
  findListItem<V3Doc>(qc, DOCS, id);

/**
 * The ops that put back what `op` changes, read from the cache before the
 * write: only the documents it really changes are named (pinning a mix of
 * pinned and not unpins only the ones it pinned).
 */
export function inverseOps(
  op: BulkDocOp,
  read: (id: string) => V3Doc | undefined
): BulkDocOp[] {
  const docs = op.ids
    .map((id) => read(id))
    .filter((d): d is V3Doc => Boolean(d));
  switch (op.action) {
    case "pin": {
      const ids = docs.filter((d) => !d.isFavorite).map((d) => d.id);
      return ids.length ? [{ action: "unpin", ids }] : [];
    }
    case "unpin": {
      const ids = docs.filter((d) => d.isFavorite).map((d) => d.id);
      return ids.length ? [{ action: "pin", ids }] : [];
    }
    case "trash": {
      const ids = docs.filter((d) => !d.trashedAt).map((d) => d.id);
      return ids.length ? [{ action: "restore", ids }] : [];
    }
    case "restore": {
      const ids = docs.filter((d) => d.trashedAt).map((d) => d.id);
      return ids.length ? [{ action: "trash", ids }] : [];
    }
    case "move": {
      const back = new Map<string | null, string[]>();
      for (const d of docs) {
        const was = d.projectId ?? null;
        if (was === op.projectId) continue;
        back.set(was, [...(back.get(was) ?? []), d.id]);
      }
      return [...back].map(([projectId, ids]) => ({
        action: "move",
        ids,
        projectId,
      }));
    }
    case "reorder": {
      const positions: Record<string, number> = {};
      for (const d of docs) positions[d.id] = d.position ?? 0;
      const ids = Object.keys(positions);
      return ids.length ? [{ action: "reorder", ids, positions }] : [];
    }
  }
}

/** The cache as it will be after `op`. */
function applyOp(qc: QueryClient, op: BulkDocOp, at: string) {
  for (const id of op.ids) {
    patchListItem<V3Doc>(qc, DOCS, id, (d) => {
      switch (op.action) {
        case "pin":
          return { ...d, isFavorite: true };
        case "unpin":
          return { ...d, isFavorite: false };
        case "trash":
          return { ...d, trashedAt: d.trashedAt ?? at };
        case "restore":
          return { ...d, trashedAt: null };
        case "move":
          return { ...d, projectId: op.projectId };
        case "reorder":
          return { ...d, position: op.positions[id] ?? d.position };
      }
    });
  }
}

/**
 * Change many documents in one go (`POST /api/pages/bulk`): the Docs grid's
 * multi-select and its Manual order. Optimistic; Undo runs the inverse ops.
 */
export function useBulkDocs() {
  return useUndoableMutation<BulkDocsVars, BulkDocsResult>({
    scope: DOCS,
    label: "change the documents",
    inverse: (qc, vars) => {
      const ops = vars.ops.flatMap((op) =>
        inverseOps(op, (id) => docOf(qc, id))
      );
      return ops.length ? { ops: ops.reverse() } : null;
    },
    optimistic: (qc, vars) => {
      const at = newDate().toISOString();
      vars.ops.forEach((op) => applyOp(qc, op, at));
    },
    request: (vars) =>
      sendChunks(vars.ops, (op) =>
        sendJson<BulkDocsResult>("/api/pages/bulk", "POST", op)
      ),
  });
}
