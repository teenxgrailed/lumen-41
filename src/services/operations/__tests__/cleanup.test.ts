import { runDailyCleanup } from "../cleanup";

const logs = jest.fn();
const idempotency = jest.fn();
const runs = jest.fn();
const info = jest.fn();
const error = jest.fn();

jest.mock("../log-expiry", () => ({ deleteExpiredLogs: () => logs() }));
jest.mock("@/lib/pwa/offline-mutation", () => ({
  reapExpiredIdempotencyRecords: () => idempotency(),
}));
jest.mock("@/services/scheduling/runs", () => ({
  reapSchedulingRuns: () => runs(),
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    info: (...a: unknown[]) => info(...a),
    error: (...a: unknown[]) => error(...a),
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
  logs.mockResolvedValue(9);
  idempotency.mockResolvedValue({ count: 4 });
  runs.mockResolvedValue({ failed: 1, deleted: 2 });
});

describe("the daily cleanup", () => {
  it("runs every kind and writes one line with the numbers", async () => {
    await expect(runDailyCleanup()).resolves.toEqual({
      logs: 9,
      idempotencyRecords: 4,
      schedulingRunsFailed: 1,
      schedulingRunsDeleted: 2,
      failed: [],
    });
    expect(info).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
  });

  it.each(["logs", "idempotencyRecords", "schedulingRuns"])(
    "still runs the others when %s fails",
    async (kind) => {
      const boom = new Error("boom");
      if (kind === "logs") logs.mockRejectedValue(boom);
      if (kind === "idempotencyRecords") idempotency.mockRejectedValue(boom);
      if (kind === "schedulingRuns") runs.mockRejectedValue(boom);
      const summary = await runDailyCleanup();
      expect(summary.failed).toEqual([kind]);
      expect(logs).toHaveBeenCalled();
      expect(idempotency).toHaveBeenCalled();
      expect(runs).toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(1);
      expect(info).not.toHaveBeenCalled();
    }
  );
});
