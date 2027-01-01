import { readFileSync } from "node:fs";
import vm from "node:vm";

/*
 * The worker's offline queue, run for real in a sandbox with a small store in
 * place of IndexedDB. The fake server keeps one revision per task and refuses
 * a write that starts from an older one, as the task route does.
 */
const source = readFileSync("public/sw.js", "utf8");
const ORIGIN = "https://app.needt.test";
const TASK = `${ORIGIN}/api/tasks/t1`;

type Row = Record<string, unknown>;
type Req<T> = { result?: T; onsuccess?: () => void };

function fakeIndexedDb() {
  const stores = new Map<string, Map<string, Row>>();
  const store = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name)!;
  };
  const answer = <T>(run: () => T) => {
    const request: Req<T> = {};
    queueMicrotask(() => {
      request.result = run();
      request.onsuccess?.();
    });
    return request;
  };
  const db = {
    transaction: () => ({
      objectStore: (name: string) => ({
        get: (key: string) => answer(() => store(name).get(key)),
        getAll: () => answer(() => [...store(name).values()]),
        put: (row: Row) =>
          answer(() => store(name).set(String(row.id ?? row.key), { ...row })),
        delete: (key: string) => answer(() => store(name).delete(key)),
        clear: () => answer(() => store(name).clear()),
      }),
    }),
  };
  return { open: () => answer(() => db), rows: store };
}

function boot() {
  const handlers: Record<string, (event: Row) => void> = {};
  const idb = fakeIndexedDb();
  const net = { online: false };
  const server = { revision: "r1", task: {} as Row, statuses: [] as number[] };
  let duringSend: (() => Promise<unknown>) | null = null;
  const fetchImpl = async (input: unknown, init?: RequestInit) => {
    if (!net.online) throw new TypeError("Failed to fetch");
    const request = new Request(input as string, init);
    const body = (await request.json()) as Row;
    const hook = duringSend;
    duringSend = null;
    await hook?.();
    const ok = request.headers.get("if-match") === server.revision;
    if (ok) {
      Object.assign(server.task, body);
      server.revision += "+";
    }
    server.statuses.push(ok ? 200 : 409);
    return new Response("{}", { status: ok ? 200 : 409 });
  };
  const scope: Record<string, unknown> = {
    location: { origin: ORIGIN, href: `${ORIGIN}/sw.js` },
    addEventListener: (type: string, fn: (event: Row) => void) => {
      handlers[type] = fn;
    },
    registration: {},
    clients: { matchAll: async () => [] },
  };
  const context = vm.createContext({
    ...scope,
    self: scope,
    fetch: fetchImpl,
    indexedDB: idb,
    caches: {},
    crypto,
    URL,
    Headers,
    Request,
    Response,
  });
  vm.runInContext(source, context);
  const say = async (data: Row) => {
    const waits: Promise<unknown>[] = [];
    handlers.message({
      data,
      ports: [],
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    await Promise.all(waits);
  };
  return {
    server,
    net,
    queue: () => [...idb.rows("mutationQueue").values()],
    whileSending: (run: () => Promise<unknown>) => (duringSend = run),
    signIn: () =>
      say({
        type: "NEEDT_SET_OFFLINE_SCOPE",
        scope: { userId: "u1", workspaceId: "w1", schemaVersion: 2 },
      }),
    sync: () => say({ type: "NEEDT_SYNC_NOW" }),
    edit: async (patch: Row, url = TASK, revision = "r1") => {
      let answer: Promise<Response> | undefined;
      handlers.fetch({
        request: new Request(url, {
          method: "PUT",
          headers: { "if-match": revision, "content-type": "application/json" },
          body: JSON.stringify(patch),
        }),
        respondWith: (p: Promise<Response>) => (answer = p),
      });
      return (await answer!).status;
    },
  };
}

it("sends two offline edits of one task as one, the later field winning", async () => {
  const sw = boot();
  await sw.signIn();
  expect(await sw.edit({ title: "First", priority: "high" })).toBe(202);
  expect(await sw.edit({ title: "Second", status: "completed" })).toBe(202);
  expect(sw.queue()).toHaveLength(1);
  sw.net.online = true;
  await sw.sync();
  expect(sw.server.statuses).toEqual([200]);
  expect(sw.server.task).toEqual({
    title: "Second",
    priority: "high",
    status: "completed",
  });
  expect(sw.queue()).toHaveLength(0);
});

it("joins an edit that a failed try has already touched", async () => {
  const sw = boot();
  await sw.signIn();
  await sw.edit({ title: "First" });
  await sw.sync();
  await sw.edit({ status: "completed" });
  sw.net.online = true;
  await sw.sync();
  expect(sw.server.statuses).toEqual([200]);
  expect(sw.server.task).toEqual({ title: "First", status: "completed" });
});

it("keeps apart other tasks and edits from another revision", async () => {
  const sw = boot();
  await sw.signIn();
  await sw.edit({ title: "One" });
  await sw.edit({ title: "Two" }, `${ORIGIN}/api/tasks/t2`);
  await sw.edit({ title: "Newer" }, TASK, "r2");
  expect(sw.queue()).toHaveLength(3);
});

it("does not lose an edit made while the first is being sent", async () => {
  const sw = boot();
  await sw.signIn();
  await sw.edit({ title: "First" });
  sw.net.online = true;
  sw.whileSending(async () => {
    sw.net.online = false;
    await sw.edit({ status: "completed" });
    sw.net.online = true;
  });
  await sw.sync();
  // Too late to join: it stays in the queue, and its refusal is shown.
  expect(sw.server.task).toEqual({ title: "First" });
  expect(sw.queue().map((item) => item.status)).toEqual(["conflict"]);
});
