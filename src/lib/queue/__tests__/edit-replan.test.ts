import { enqueueEditReplan } from "../enqueue";

interface Held {
  data: { edited?: string[] };
  state: string;
}
const jobs = new Map<string, Held>();
const add = jest.fn(
  async (_name: string, data: Held["data"], options: { jobId: string }) => {
    jobs.set(options.jobId, { data, state: "delayed" });
    return { id: options.jobId };
  }
);

jest.mock("@/lib/queue/queues", () => ({
  getRescheduleQueue: () => ({
    add,
    getJob: async (id: string) => {
      const held = jobs.get(id);
      return held
        ? {
            data: held.data,
            getState: async () => held.state,
            remove: async () => void jobs.delete(id),
          }
        : undefined;
    },
  }),
}));
jest.mock("@/lib/queue/connection", () => ({
  isQueueConfigured: () => true,
}));

const previous = process.env.REDIS_URL;
beforeAll(() => {
  process.env.REDIS_URL = "redis://test";
});
afterAll(() => {
  process.env.REDIS_URL = previous;
});
beforeEach(() => {
  jobs.clear();
  add.mockClear();
});

it("keeps one waiting replan, pushed back, with every edited task", async () => {
  await enqueueEditReplan("u", ["a"]);
  await enqueueEditReplan("u", ["b", "a"]);
  expect(jobs.size).toBe(1);
  expect(jobs.get("edit-replan-u")!.data.edited).toEqual(["a", "b"]);
  expect(add.mock.calls[1][2]).toMatchObject({ delay: 130_000 });
});

it("queues the next one while one runs", async () => {
  await enqueueEditReplan("u", ["a"]);
  jobs.get("edit-replan-u")!.state = "active";
  await enqueueEditReplan("u", ["b"]);
  expect(jobs.get("edit-replan-u-next")!.data.edited).toEqual(["b"]);
  expect(jobs.size).toBe(2);
});
