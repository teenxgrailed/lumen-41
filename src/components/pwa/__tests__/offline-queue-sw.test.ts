import { ORIGIN, bootWorker } from "./sw-sandbox";

/*
 * What the worker does with changes made without a network. The fake server
 * keeps one revision per task and refuses a write that starts from an older
 * one, as the task route does.
 */
type Row = Record<string, unknown>;

function setup() {
  const net = { online: false };
  const revisions: Record<string, string> = {};
  const tasks: Record<string, Row> = {};
  const answers: string[] = [];
  const broken: Record<string, number> = {};
  let duringSend: (() => Promise<unknown>) | null = null;
  const network = async (request: Request) => {
    if (!net.online) throw new TypeError("Failed to fetch");
    const id = new URL(request.url).pathname.split("/").pop()!;
    const body = JSON.parse((await request.text()) || "{}") as Row;
    const hook = duringSend;
    duringSend = null;
    await hook?.();
    const revision = (revisions[id] ??= "r1");
    const status =
      broken[id] ?? (request.headers.get("if-match") === revision ? 200 : 409);
    if (status === 200) {
      tasks[id] = { ...tasks[id], ...body };
      revisions[id] = `${revision}+`;
    }
    answers.push(`${id} ${status}`);
    return new Response("{}", { status });
  };
  const sw = bootWorker(network);
  return {
    ...sw,
    network,
    net,
    tasks,
    revisions,
    answers,
    broken,
    whileSending: (run: () => Promise<unknown>) => (duringSend = run),
    change: async (id: string, patch: Row, revision?: string) =>
      (await sw.request(sw.edit(`/api/tasks/${id}`, patch, revision)))?.status,
    states: () => sw.queue().map((item) => item.status),
  };
}

it("sends two edits of one task as one, the later field winning", async () => {
  const sw = setup();
  await sw.signIn();
  expect(await sw.change("t1", { title: "First", priority: "high" })).toBe(202);
  expect(await sw.change("t1", { title: "Second" })).toBe(202);
  expect(sw.queue()).toHaveLength(1);
  sw.net.online = true;
  await sw.sync();
  expect(sw.answers).toEqual(["t1 200"]);
  expect(sw.tasks.t1).toEqual({ title: "Second", priority: "high" });
  expect(sw.queue()).toEqual([]);
});

it("leaves a task open after a tick and its Undo", async () => {
  const sw = setup();
  await sw.signIn();
  await sw.change("t1", { status: "completed" });
  await sw.sync(); // a try that fails in between changes nothing
  await sw.change("t1", { status: "todo" });
  sw.net.online = true;
  await sw.sync();
  expect(sw.answers).toEqual(["t1 200"]);
  expect(sw.tasks.t1).toEqual({ status: "todo" });
});

it("keeps apart other tasks and edits from another revision", async () => {
  const sw = setup();
  await sw.signIn();
  await sw.change("t1", { title: "One" });
  await sw.change("t2", { title: "Two" });
  await sw.change("t1", { title: "Newer" }, "r2");
  expect(sw.queue()).toHaveLength(3);
});

it("does not join an edit to one that is being sent", async () => {
  const sw = setup();
  await sw.signIn();
  await sw.change("t1", { title: "First" });
  sw.net.online = true;
  sw.whileSending(async () => {
    sw.net.online = false;
    await sw.change("t1", { status: "completed" });
    sw.net.online = true;
  });
  await sw.sync();
  // Too late to join: it is refused, and the page is told.
  expect(sw.tasks.t1).toEqual({ title: "First" });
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

it("never keeps deleting for good for later", async () => {
  const sw = setup();
  await sw.signIn();
  const remove = (query: string) =>
    sw.request(
      new Request(`${ORIGIN}/api/tasks/t1${query}`, { method: "DELETE" })
    );
  // The browser's own request, which fails at once without a network.
  expect(await remove("?permanent=true")).toBeNull();
  expect(sw.queue()).toEqual([]);
  expect((await remove(""))?.status).toBe(202);
});

it("sends the others past a refused or a failing one", async () => {
  const sw = setup();
  await sw.signIn();
  await sw.change("gone", { title: "A" });
  await sw.change("sick", { title: "B" });
  await sw.change("t1", { title: "C" });
  sw.broken.gone = 404;
  sw.broken.sick = 500;
  sw.net.online = true;
  await sw.sync();
  expect(sw.tasks).toEqual({ t1: { title: "C" } });
  expect(sw.states()).toEqual(["rejected", "retry"]);

  // The page has told the person: the refused one goes, the other waits.
  await sw.dropRefused();
  expect(sw.states()).toEqual(["retry"]);
  delete sw.broken.sick;
  await sw.sync();
  expect(sw.queue()).toEqual([]);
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
