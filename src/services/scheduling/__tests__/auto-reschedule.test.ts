import { sweepAutoReschedule } from "../auto-reschedule";

const findFlag = jest.fn();
const findUsers = jest.fn();
const enabled = jest.fn();
const enqueue = jest.fn();

jest.mock("@/lib/prisma", () => ({
  prisma: {
    featureFlag: { findUnique: () => findFlag() },
    user: { findMany: () => findUsers() },
  },
}));
jest.mock("@/lib/feature-flags", () => ({
  isFeatureEnabled: (...a: unknown[]) => enabled(...a),
}));
jest.mock("@/lib/queue/enqueue", () => ({
  enqueueReschedule: (id: string) => enqueue(id),
}));
jest.mock("@/lib/logger", () => ({ logger: { info: jest.fn() } }));

beforeEach(() => {
  jest.clearAllMocks();
  findUsers.mockResolvedValue([{ id: "a" }, { id: "b" }]);
});

describe("the scheduled replan", () => {
  it("does nothing, and reads no people, while the flag has no row", async () => {
    findFlag.mockResolvedValue(null);
    await expect(sweepAutoReschedule()).resolves.toEqual({ queued: 0 });
    expect(findUsers).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("queues only the people the flag is on for", async () => {
    findFlag.mockResolvedValue({ key: "auto_reschedule" });
    enabled.mockImplementation(async (_key: string, id: string) => id === "b");
    await expect(sweepAutoReschedule()).resolves.toEqual({ queued: 1 });
    expect(enqueue.mock.calls).toEqual([["b"]]);
  });
});
