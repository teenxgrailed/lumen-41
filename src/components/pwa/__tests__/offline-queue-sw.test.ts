import { ORIGIN, bootWorker } from "./sw-sandbox";

/*
 * What the worker does with changes made without a network. The fake server
 * refuses a change to a field that somebody else has changed since the person
 * saw it, and answers a repeated key without writing again, as the task route
 * does. The fake page sends what it shows, and is never refreshed.
 */
type Row = Record<string, unknown>;

function setup() {
  const net = { online: false, losesAnswers: false };
  const page: Record<string, Row> = {};
  const tasks: Record<string, Row> = {};
  const answers: string[] = [];
  const broken: Record<string, number> = {};
  const done = new Set<string>();
  let duringSend: (() => Promise<unknown>) | null = null;
  const network = async (request: Request) => {
    if (!net.online) throw new TypeError("Failed to fetch");
    const id = new URL(request.url).pathname.split("/").pop()!;
    const key = request.headers.get("x-idempotency-key")!;
    const body = JSON.parse((await request.text()) || "{}") as Row;
    const hook = duringSend;
    duringSend = null;
    await hook?.();
    const json = (status: number, value: Row) => {
      answers.push(`${id} ${status}`);
      if (net.losesAnswers) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify(value), { status });
    };
    if (broken[id]) return json(broken[id], {});
    if (done.has(key)) return json(202, {});
    const { seen, ...patch } = body as { seen: Row } & Row;
    if (Object.keys(patch).some((k) => tasks[id]?.[k] !== seen[k]))
      return json(409, {});
    tasks[id] = { ...tasks[id], ...patch };
    done.add(key);
    return json(200, {});
  };
  const sw = bootWorker(network);
  return {
    ...sw,
    network,
    net,
    tasks,
    answers,
    broken,
    whileSending: (run: () => Promise<unknown>) => (duringSend = run),
    change: async (id: string, patch: Row) => {
      const shown = page[id] ?? {};
      const seen = Object.fromEntries(
        Object.keys(patch).map((key) => [key, shown[key]])
      );
      page[id] = { ...shown, ...patch };
      const edit = sw.edit(`/api/tasks/${id}`, { ...patch, seen }, "r1", id);
      return (await sw.request(edit))?.status;
    },
    states: () => sw.queue().map((item) => item.status),
  };
}

it("sends a tick and its Undo in order, and the task stays open", async () => {
  const sw = setup();
  await sw.signIn();
  expect(await sw.change("t1", { status: "completed" })).toBe(202);
  expect(await sw.change("t1", { status: "todo" })).toBe(202);
  sw.net.online = true;
  await sw.sync();
  expect(sw.answers).toEqual(["t1 200", "t1 200"]);
  expect(sw.tasks.t1).toEqual({ status: "todo" });
  expect(sw.queue()).toEqual([]);
});

it("follows a write whose answer was lost", async () => {
  const sw = setup();
  await sw.signIn();
  sw.net.online = true;
  sw.net.losesAnswers = true;
  expect(await sw.change("t1", { status: "completed" })).toBe(202);
  sw.net.online = false;
  sw.net.losesAnswers = false;
  await sw.change("t1", { estimatedMinutes: 45 });
  sw.net.online = true;
  await sw.sync();
  expect(sw.answers).toEqual(["t1 200", "t1 202", "t1 200"]);
  expect(sw.tasks.t1).toEqual({ status: "completed", estimatedMinutes: 45 });
});

it("follows a write that is being sent", async () => {
  const sw = setup();
  await sw.signIn();
  await sw.change("t1", { estimatedMinutes: 45 });
  sw.net.online = true;
  sw.whileSending(async () => {
    sw.net.online = false;
    void sw.change("t1", { status: "completed" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    sw.net.online = true;
  });
  await sw.sync();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await sw.sync();
  expect(sw.tasks.t1).toEqual({ status: "completed", estimatedMinutes: 45 });
  expect(sw.queue()).toEqual([]);
});

it("sends what was kept before a change made online", async () => {
  const sw = setup();
  await sw.signIn();
  await sw.change("t1", { status: "completed", estimatedMinutes: 30 });
  sw.net.online = true;
  expect(await sw.change("t1", { estimatedMinutes: 45 })).toBe(200);
  expect(sw.tasks.t1).toEqual({ status: "completed", estimatedMinutes: 45 });
  expect(sw.queue()).toEqual([]);
});

it("sends a third change made before the page was refreshed", async () => {
  const sw = setup();
  await sw.signIn();
  await sw.change("t1", { status: "completed" });
  await sw.change("t1", { status: "todo" });
  sw.net.online = true;
  await sw.sync();
  sw.net.online = false;
  await sw.change("t1", { estimatedMinutes: 45 });
  sw.net.online = true;
  await sw.sync();
  expect(sw.queue()).toEqual([]);
  expect(sw.tasks.t1).toEqual({ status: "todo", estimatedMinutes: 45 });
});

it("names a refused change whichever workspace is open", async () => {
  const sw = setup();
  await sw.signIn("u1", "w1");
  await sw.change("t1", { status: "completed" });
  await sw.signIn("u1", "w2");
  sw.broken.t1 = 404;
  sw.net.online = true;
  await sw.sync();
  expect(sw.told.at(-1)).toMatchObject({ count: 0, refused: ["t1"] });
  await sw.dropRefused();
  expect(sw.queue()).toEqual([]);
});

it("does not follow somebody else's write", async () => {
  const sw = setup();
  await sw.signIn();
  await sw.change("t1", { status: "completed" });
  sw.tasks.t1 = { status: "in_progress" };
  sw.net.online = true;
  await sw.sync();
  expect(sw.tasks.t1).toEqual({ status: "in_progress" });
  expect(sw.states()).toEqual(["conflict"]);
});

it("keeps a change made after the browser restarted the worker", async () => {
  const before = setup();
  await before.signIn();
  const after = bootWorker(before.network, before.storage);
  const answer = await after.request(
    after.edit("/api/tasks/t1", { status: "completed" })
  );
  expect(answer?.status).toBe(202);
  expect(after.queue()).toMatchObject([{ userId: "u1", workspaceId: "w1" }]);
});

it("leaves a box ticked in a document to the server", async () => {
  const sw = setup();
  await sw.signIn();
  const box = new Request(`${ORIGIN}/api/tasks/t1`, {
    method: "PUT",
    body: JSON.stringify({ status: "completed" }),
  });
  // No revision to start from: the browser sends it itself, unstamped.
  expect(await sw.request(box)).toBeNull();
});

it("keeps nothing the page did not ask to keep", async () => {
  const sw = setup();
  await sw.signIn();
  const headers = { "if-match": "r1" };
  const rename = new Request(`${ORIGIN}/api/tasks/t1`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ title: "New" }),
  });
  await expect(sw.request(rename)).rejects.toThrow("Failed to fetch");
  for (const query of ["", "?permanent=true"]) {
    const url = `${ORIGIN}/api/tasks/t1${query}`;
    const remove = new Request(url, { method: "DELETE", headers });
    await expect(sw.request(remove)).rejects.toThrow("Failed to fetch");
  }
  expect(sw.queue()).toEqual([]);
});

it("sends the others past a refused or a failing one, and names the refused", async () => {
  const sw = setup();
  await sw.signIn();
  await sw.change("gone", { status: "completed" });
  await sw.change("sick", { status: "completed" });
  await sw.change("t1", { status: "completed" });
  sw.broken.gone = 404;
  sw.broken.sick = 500;
  sw.net.online = true;
  await sw.sync();
  expect(sw.tasks).toEqual({ t1: { status: "completed" } });
  expect(sw.states()).toEqual(["rejected", "retry"]);

  // A page that asks a restarted worker is told too.
  const after = bootWorker(sw.network, sw.storage);
  await after.ask();
  expect(after.told.at(-1)).toMatchObject({ count: 2, refused: ["gone"] });
  await after.dropRefused();
  expect(after.queue().map((item) => item.status)).toEqual(["retry"]);
  delete sw.broken.sick;
  await after.sync();
  expect(after.queue()).toEqual([]);
});

it("keeps nothing for a person who signed out while the request failed", async () => {
  let fail: () => void = () => undefined;
  const sw = bootWorker(
    () =>
      new Promise((_, reject) => {
        fail = () => reject(new TypeError("Failed to fetch"));
      })
  );
  await sw.signIn();
  const answer = sw.request(sw.edit("/api/tasks/t1", { title: "Private" }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  await sw.clear();
  fail();
  expect((await answer)?.status).toBe(503);
  expect(sw.queue()).toEqual([]);
});
