import { readFileSync } from "node:fs";
import vm from "node:vm";

/*
 * `public/sw.js` run for real in a sandbox, with a small store in place of
 * IndexedDB and a network the test plays.
 */
export const ORIGIN = "https://app.needt.test";

type Row = Record<string, unknown>;
type Handler = (event: Row) => void;

function fakeIndexedDb() {
  const stores = new Map<string, Map<string, Row>>();
  const rows = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name)!;
  };
  const answer = <T>(run: () => T) => {
    const request: { result?: T; onsuccess?: () => void } = {};
    queueMicrotask(() => {
      request.result = run();
      request.onsuccess?.();
    });
    return request;
  };
  const db = {
    transaction: () => ({
      objectStore: (name: string) => ({
        get: (key: string) => answer(() => rows(name).get(key)),
        getAll: () => answer(() => [...rows(name).values()]),
        put: (row: Row) =>
          answer(() => void rows(name).set(String(row.id ?? row.key), row)),
        delete: (key: string) => answer(() => void rows(name).delete(key)),
        clear: () => answer(() => rows(name).clear()),
      }),
    }),
  };
  return { open: () => answer(() => db), rows };
}

export function bootWorker(
  network: (request: Request) => Promise<Response>,
  /** The store of an earlier worker, for one the browser has restarted. */
  storage = fakeIndexedDb()
) {
  const handlers: Record<string, Handler> = {};
  const saved = new Map<string, Response>();
  const told: Row[] = [];
  const scope: Row = {
    location: { origin: ORIGIN, href: `${ORIGIN}/sw.js` },
    addEventListener: (type: string, fn: Handler) => {
      handlers[type] = fn;
    },
    registration: {},
    clients: {
      matchAll: async () => [{ postMessage: (data: Row) => told.push(data) }],
    },
  };
  const context = vm.createContext({
    ...scope,
    self: scope,
    fetch: async (input: RequestInfo, init?: RequestInit) => {
      const request = new Request(input, init);
      // Node's Request drops the identity of the signal; keep the caller's.
      const signal = init?.signal;
      if (!signal) return network(request);
      return Promise.race([
        network(request),
        new Promise<Response>((_, reject) =>
          signal.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          )
        ),
      ]);
    },
    indexedDB: storage,
    caches: {
      keys: async () => [
        ...new Set([...saved.keys()].map((k) => k.split(" ")[0])),
      ],
      delete: async (name: string) => {
        for (const key of saved.keys())
          if (key.startsWith(`${name} `)) saved.delete(key);
      },
      open: async (name: string) => ({
        match: async (request: Request) => saved.get(`${name} ${request.url}`),
        put: async (request: Request, response: Response) =>
          void saved.set(`${name} ${request.url}`, response),
      }),
    },
    AbortController,
    crypto,
    setTimeout,
    URL,
    Headers,
    Request,
    Response,
  });
  vm.runInContext(readFileSync("public/sw.js", "utf8"), context);

  const say = async (data: Row) => {
    const waits: Promise<unknown>[] = [];
    let answer: Row | null = null;
    handlers.message({
      data,
      ports: [{ postMessage: (message: Row) => (answer = message) }],
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    await Promise.all(waits);
    return answer as Row | null;
  };
  return {
    storage,
    saved,
    queue: () => [...storage.rows("mutationQueue").values()],
    signIn: (userId = "u1", workspaceId = "w1") =>
      say({
        type: "NEEDT_SET_OFFLINE_SCOPE",
        scope: { userId, workspaceId, schemaVersion: 2 },
      }),
    sync: () => say({ type: "NEEDT_SYNC_NOW" }),
    clear: () => say({ type: "NEEDT_CLEAR_OFFLINE_DATA" }),
    dropRefused: () => say({ type: "NEEDT_DROP_REFUSED" }),
    /** What the page gets for a request, or null when the worker lets it by. */
    request: async (request: Request): Promise<Response | null> => {
      let answer: Promise<Response> | null = null;
      handlers.fetch({
        request,
        respondWith: (p: Promise<Response>) => {
          answer = p;
        },
      });
      return answer;
    },
    ask: () => say({ type: "NEEDT_OFFLINE_STATE_REQUEST" }),
    told,
    edit: (path: string, patch: Row, revision = "r1", title = "Task") =>
      new Request(`${ORIGIN}${path}`, {
        method: "PUT",
        headers: {
          "if-match": revision,
          "content-type": "application/json",
          "x-needt-keep-offline": encodeURIComponent(title),
        },
        body: JSON.stringify(patch),
      }),
  };
}
