import { ORIGIN, bootWorker } from "./sw-sandbox";

/*
 * Signing out leaves nothing of the person on the device, also when the
 * worker is in the middle of sending their changes or reading their tasks.
 */
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  });

it("stops a send that is under way, and puts nothing back", async () => {
  let online = false;
  const sent: string[] = [];
  const sw = bootWorker(async (request) => {
    if (!online) throw new TypeError("Failed to fetch");
    sent.push(new URL(request.url).pathname);
    return new Promise(() => undefined); // a server that never answers
  });
  await sw.signIn();
  await sw.request(sw.edit("/api/tasks/t1", { title: "Private" }));
  await sw.request(sw.edit("/api/tasks/t2", { title: "Private too" }));
  expect(sw.queue()).toHaveLength(2);

  online = true;
  const sending = sw.sync();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(sent).toEqual(["/api/tasks/t1"]);
  await sw.clear();
  await sending;
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(sw.queue()).toEqual([]);
  expect(sent).toEqual(["/api/tasks/t1"]);
});

it("does not save an answer that arrives after signing out", async () => {
  let answer: (response: Response) => void = () => undefined;
  const sw = bootWorker(() => new Promise((resolve) => (answer = resolve)));
  await sw.signIn();
  const page = sw.request(new Request(`${ORIGIN}/api/tasks`));
  await new Promise((resolve) => setTimeout(resolve, 10));
  await sw.clear();
  answer(json([{ title: "Private" }]));
  expect((await page)?.status).toBe(200);
  expect([...sw.storage.rows("snapshots").values()]).toEqual([]);
  expect(sw.saved.size).toBe(0);
});

it("sends one pass at a time", async () => {
  let online = false;
  let sent = 0;
  const sw = bootWorker(async () => {
    if (!online) throw new TypeError("Failed to fetch");
    sent += 1;
    return json({});
  });
  await sw.signIn();
  await sw.request(sw.edit("/api/tasks/t1", { title: "Once" }));
  online = true;
  await Promise.all([sw.sync(), sw.sync()]);
  expect(sent).toBe(1);
  expect(sw.queue()).toEqual([]);
});
