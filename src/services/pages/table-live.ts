/**
 * A table edit on a page somebody has open. The collaboration server owns such
 * a page, so a saved-blocks write is refused; instead the web server joins the
 * same room as one more editor, for one edit, exactly as a second browser tab
 * would. The server authorises it, merges it with what people are typing and
 * saves it.
 *
 * Only the named table is touched, directly in the Yjs tree. The document is
 * never converted to the editor schema and written back, so a block this
 * server does not know about cannot be dropped or rewritten.
 */
import { issuePageCollaborationToken } from "@/services/pages/page-collaboration-token";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import type { JSONContent } from "@tiptap/core";
import { yXmlFragmentToProsemirrorJSON } from "y-prosemirror";

import type { PageAccessActor } from "@/lib/auth/page-auth";
import { Yjs as Y } from "@/lib/collaboration/yjs";
import { logger } from "@/lib/logger";
import { TableNotFoundError, type TablePatch } from "@/lib/pages/table-data";

import { pageCollaborationDocumentName } from "./page-collaboration-protocol";

const LOG_SOURCE = "PageTableLive";
const FIELD = "default";
const TIMEOUT_MS = 5_000;

/** The room could not be joined or written to; nothing was changed. */
export class LiveTableUnavailableError extends Error {
  readonly code = "PAGE_COLLABORATION_UNREACHABLE";
}

/**
 * The edit was sent but never confirmed, so it may or may not be in the page.
 * A blind retry could add the same rows twice.
 */
export class LiveTableUncertainError extends Error {
  readonly code = "PAGE_COLLABORATION_UNCONFIRMED";

  constructor() {
    super(
      "The change was sent to the open page but not confirmed. Read the table before trying again."
    );
  }
}

function collaborationUrl() {
  return (
    process.env.COLLABORATION_INTERNAL_URL ||
    process.env.COLLABORATION_PUBLIC_URL ||
    process.env.NEXT_PUBLIC_COLLABORATION_URL ||
    "ws://localhost:1234"
  );
}

/** Editor JSON of one of our own nodes as Yjs, the way y-prosemirror stores it. */
function yNode(node: JSONContent): Y.XmlElement | Y.XmlText {
  if (node.type === "text") {
    const text = new Y.XmlText();
    text.insert(0, node.text ?? "");
    return text;
  }
  const element = new Y.XmlElement(node.type ?? "paragraph");
  for (const [name, value] of Object.entries(node.attrs ?? {})) {
    if (value !== null && value !== undefined) {
      element.setAttribute(name, value as string);
    }
  }
  if (node.content?.length) element.insert(0, node.content.map(yNode));
  return element;
}

export interface LiveTable {
  /** The table as it is in the room now. */
  json: JSONContent;
  element: Y.XmlElement;
}

export function findLiveTable(document: Y.Doc, tableId: string): LiveTable {
  const fragment = document.getXmlFragment(FIELD);
  const index = fragment
    .toArray()
    .findIndex(
      (child) =>
        child instanceof Y.XmlElement &&
        child.nodeName === "table" &&
        child.getAttribute("blockId") === tableId
    );
  if (index < 0) throw new TableNotFoundError();
  const json = yXmlFragmentToProsemirrorJSON(fragment).content?.[index];
  return {
    json: json as JSONContent,
    element: fragment.get(index) as Y.XmlElement,
  };
}

export function liveTables(document: Y.Doc): JSONContent[] {
  const json = yXmlFragmentToProsemirrorJSON(document.getXmlFragment(FIELD));
  return ((json.content ?? []) as JSONContent[]).filter(
    (node) => node.type === "table"
  );
}

export function patchLiveTable(table: LiveTable, patch: TablePatch) {
  for (const { row, cell, content } of patch.set) {
    const target = (table.element.get(row) as Y.XmlElement).get(
      cell
    ) as Y.XmlElement;
    target.delete(0, target.length);
    target.insert(0, content.map(yNode));
  }
  if (patch.append.length) {
    table.element.insert(table.element.length, patch.append.map(yNode));
  }
}

export function appendLiveTable(document: Y.Doc, table: JSONContent) {
  const fragment = document.getXmlFragment(FIELD);
  fragment.insert(fragment.length, [yNode(table)]);
}

function waitFor(
  provider: HocuspocusProvider,
  done: () => boolean,
  failed: Promise<never>
) {
  return Promise.race([
    failed,
    new Promise<void>((resolve) => {
      const check = () => {
        if (!done()) return;
        provider.off("synced", check);
        provider.off("unsyncedChanges", check);
        resolve();
      };
      provider.on("synced", check);
      provider.on("unsyncedChanges", check);
      check();
    }),
  ]);
}

/** The last live write queued for each page in this process. */
const writing = new Map<string, Promise<unknown>>();

/**
 * Runs the writes of one page one after another, so each joins the room after
 * the one before it was confirmed and plans against its result. Without this,
 * two writes with the same `expect` both pass and their cell edits merge.
 *
 * The queue is per web process. With several, writes through different ones
 * can still be planned side by side and merge in one cell.
 */
function oneAtATime<T>(pageId: string, run: () => Promise<T>): Promise<T> {
  const result = (writing.get(pageId) ?? Promise.resolve()).then(run);
  // A failed or timed-out write frees the queue like a finished one.
  const done = result.then(
    () => undefined,
    () => undefined
  );
  writing.set(pageId, done);
  void done.then(() => {
    if (writing.get(pageId) === done) writing.delete(pageId);
  });
  return result;
}

/**
 * Joins the page's room, runs `work` on the synced document in one
 * transaction, waits until the server has taken the change, and leaves.
 * `work` is synchronous on purpose: no remote edit can arrive between what it
 * reads and what it writes. Writes to one page wait for each other. Returns
 * null when the actor may not open the page.
 *
 * Throws `LiveTableUnavailableError` when the room cannot be used and
 * `LiveTableUncertainError` when a sent change was not confirmed. Errors from
 * `work` pass through; it must check everything before it changes anything.
 */
export function withLivePage<T>(
  actor: PageAccessActor,
  pageId: string,
  work: (document: Y.Doc) => T,
  options: { write: boolean }
): Promise<T | null> {
  const run = () => joinLivePage(actor, pageId, work, options);
  return options.write ? oneAtATime(pageId, run) : run();
}

async function joinLivePage<T>(
  actor: PageAccessActor,
  pageId: string,
  work: (document: Y.Doc) => T,
  options: { write: boolean }
): Promise<T | null> {
  if (process.env.COLLABORATION_DISABLED === "1") {
    throw new LiveTableUnavailableError("Collaboration is switched off");
  }
  const { HocuspocusProvider, HocuspocusProviderWebsocket } = await import(
    "@hocuspocus/provider"
  );

  const document = new Y.Doc();
  let fail: (reason: string) => void = () => {};
  const failed = new Promise<never>((_, reject) => {
    fail = (reason) => reject(new LiveTableUnavailableError(reason));
  });
  failed.catch(() => undefined);
  const timer = setTimeout(() => fail("timed out"), TIMEOUT_MS);

  let socket: InstanceType<typeof HocuspocusProviderWebsocket> | null = null;
  let provider: HocuspocusProvider | null = null;
  try {
    // Inside the time limit: a queued write must always let the next one go.
    const issued = await Promise.race([
      issuePageCollaborationToken(actor, pageId, null),
      failed,
    ]);
    if (!issued) return null;
    const ws = new HocuspocusProviderWebsocket({
      url: collaborationUrl(),
      autoConnect: false,
      maxAttempts: 1,
      // A dropped socket ends this one edit: it is never retried behind the
      // caller's back.
      onClose: () => {
        ws.disconnect();
        fail("connection closed");
      },
    });
    socket = ws;
    provider = new HocuspocusProvider({
      websocketProvider: ws,
      name: pageCollaborationDocumentName(pageId),
      document,
      token: issued.token,
      // No presence: nobody should see a cursor appear for one edit.
      awareness: null,
      onAuthenticationFailed: () => fail("authentication failed"),
      onClose: () => fail("closed by the server"),
    });
    provider.attach();
    ws.connect().catch(() => fail("could not connect"));

    const joined = provider;
    await waitFor(joined, () => joined.synced, failed);
    if (options.write && joined.authorizedScope !== "read-write") {
      throw new LiveTableUnavailableError("the room is read only");
    }
    let result!: T;
    let changed = false;
    const noteChange = () => {
      changed = true;
    };
    document.on("update", noteChange);
    document.transact(() => {
      result = work(document);
    });
    if (changed) {
      await waitFor(joined, () => !joined.hasUnsyncedChanges, failed).catch(
        () => {
          throw new LiveTableUncertainError();
        }
      );
    }
    return result;
  } catch (error) {
    if (
      error instanceof LiveTableUnavailableError ||
      error instanceof LiveTableUncertainError
    ) {
      logger.warn(
        "Could not reach a page's live room",
        { pageId, error: error.message },
        LOG_SOURCE
      );
    }
    throw error;
  } finally {
    clearTimeout(timer);
    provider?.destroy();
    socket?.destroy();
    document.destroy();
  }
}
