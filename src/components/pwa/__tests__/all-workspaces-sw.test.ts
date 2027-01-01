import { bootWorker } from "./sw-sandbox";

/*
 * What is waiting on the device belongs to the person, not to the workspace
 * that happens to be open: signing out clears all of it, so a sync sends all
 * of it and the count it answers with covers all of it.
 */
function worker() {
  const net = { online: false, sent: [] as string[], refuse: "" };
  const sw = bootWorker(async (request) => {
    if (!net.online) throw new TypeError("Failed to fetch");
    const path = new URL(request.url).pathname;
    net.sent.push(`${request.headers.get("x-workspace-id")} ${path}`);
    return new Response("{}", { status: path === net.refuse ? 409 : 200 });
  });
  return { sw, net };
}

it("sends a change made in the workspace that was open before", async () => {
  const { sw, net } = worker();
  await sw.signIn("u1", "w1");
  await sw.request(sw.edit("/api/tasks/t1", { title: "In w1" }));
  await sw.signIn("u1", "w2");

  net.online = true;
  const answer = await sw.sync();

  expect(net.sent).toEqual(["w1 /api/tasks/t1"]);
  expect(answer).toEqual({ ok: true, left: 0 });
});

it("counts it while offline", async () => {
  const { sw } = worker();
  await sw.signIn("u1", "w1");
  await sw.request(sw.edit("/api/tasks/t1", { title: "In w1" }));
  await sw.signIn("u1", "w2");

  await expect(sw.sync()).resolves.toEqual({ ok: true, left: 1 });
});

it("does not hold other tasks back for a refusal, in any workspace", async () => {
  const { sw, net } = worker();
  await sw.signIn("u1", "w1");
  await sw.request(sw.edit("/api/tasks/t1", { title: "Refused" }));
  await sw.request(sw.edit("/api/tasks/t2", { title: "Another task" }));
  await sw.signIn("u1", "w2");
  await sw.request(sw.edit("/api/tasks/t3", { title: "In w2" }));

  net.online = true;
  net.refuse = "/api/tasks/t1";
  const answer = await sw.sync();

  expect(net.sent).toEqual([
    "w1 /api/tasks/t1",
    "w1 /api/tasks/t2",
    "w2 /api/tasks/t3",
  ]);
  expect(answer).toEqual({ ok: true, left: 1 });
});
