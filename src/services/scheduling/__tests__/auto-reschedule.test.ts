import {
  replanAfterEdit,
  replanOnReturn,
  sweepAutoReschedule,
} from "../auto-reschedule";

const findFlag = jest.fn();
const findUsers = jest.fn();
const enabled = jest.fn();
const enqueue = jest.fn();

jest.mock("@/lib/prisma", () => ({
  prisma: {
    featureFlag: { findUnique: () => findFlag() },
    user: { findMany: (args: unknown) => findUsers(args) },
  },
}));
jest.mock("@/lib/feature-flags", () => ({
  isFeatureEnabled: (...a: unknown[]) => enabled(...a),
}));
jest.mock("@/lib/queue/enqueue", () => ({
  enqueueAutoPlan: (id: string) => enqueue(id),
  enqueueEditReplan: (id: string, ids: string[]) => enqueue(id, ids),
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

  it("only asks for people seen in the last 14 days", async () => {
    findFlag.mockResolvedValue({ key: "auto_reschedule" });
    enabled.mockResolvedValue(false);
    const before = Date.now();
    await sweepAutoReschedule();
    const since = findUsers.mock.calls[0][0].where.lastActiveAt.gte as Date;
    expect(before - since.getTime()).toBeLessThanOrEqual(14 * 86_400_000);
    expect(before - since.getTime()).toBeGreaterThan(13.9 * 86_400_000);
  });

  it("queues nothing after an edit without the flag", async () => {
    findFlag.mockResolvedValue(null);
    await replanAfterEdit("a", ["t"]);
    expect(enqueue).not.toHaveBeenCalled();
    expect(enabled).not.toHaveBeenCalled();
    findFlag.mockResolvedValue({ key: "auto_reschedule" });
    enabled.mockResolvedValue(true);
    await replanAfterEdit("a", ["t"]);
    expect(enqueue.mock.calls).toEqual([["a", ["t"]]]);
  });

  it("plans a returning person at once, only with the flag", async () => {
    findFlag.mockResolvedValue(null);
    await replanOnReturn("a");
    expect(enqueue).not.toHaveBeenCalled();
    findFlag.mockResolvedValue({ key: "auto_reschedule" });
    enabled.mockResolvedValue(true);
    await replanOnReturn("a");
    expect(enqueue.mock.calls).toEqual([["a"]]);
  });
});
