import { LOG_DELETE_BATCH, runDailyCleanup } from "../cleanup";

const findMany = jest.fn();
const deleteMany = jest.fn();
const idempotency = jest.fn();
const runs = jest.fn();
const info = jest.fn();
const error = jest.fn();

jest.mock("@/lib/prisma", () => ({
  prisma: {
    log: {
      findMany: (a: unknown) => findMany(a),
      deleteMany: (a: unknown) => deleteMany(a),
    },
  },
}));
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

const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `l${i}` }));

beforeEach(() => {
  jest.clearAllMocks();
  findMany.mockReset().mockResolvedValue([]);
  deleteMany.mockImplementation(async (a: { where: { id: { in: [] } } }) => ({
    count: a.where.id.in.length,
  }));
  idempotency.mockResolvedValue({ count: 4 });
  runs.mockResolvedValue({ failed: 1, deleted: 2 });
});

describe("the daily cleanup", () => {
  it("deletes expired logs in batches and writes one line with the numbers", async () => {
    findMany
      .mockResolvedValueOnce(rows(LOG_DELETE_BATCH))
      .mockResolvedValueOnce(rows(LOG_DELETE_BATCH))
      .mockResolvedValueOnce(rows(7));
    const summary = await runDailyCleanup();
    expect(summary).toEqual({
      logs: LOG_DELETE_BATCH * 2 + 7,
      idempotencyRecords: 4,
      schedulingRunsFailed: 1,
      schedulingRunsDeleted: 2,
      failed: [],
    });
    expect(deleteMany).toHaveBeenCalledTimes(3);
    expect(findMany.mock.calls[0][0]).toMatchObject({
      where: { expiresAt: { lt: expect.any(Date) } },
      take: LOG_DELETE_BATCH,
    });
    expect(info).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
  });

  it.each(["logs", "idempotencyRecords", "schedulingRuns"])(
    "still runs the others when %s fails",
    async (kind) => {
      const boom = new Error("boom");
      if (kind === "logs") findMany.mockRejectedValue(boom);
      if (kind === "idempotencyRecords") idempotency.mockRejectedValue(boom);
      if (kind === "schedulingRuns") runs.mockRejectedValue(boom);
      const summary = await runDailyCleanup();
      expect(summary.failed).toEqual([kind]);
      expect(findMany).toHaveBeenCalled();
      expect(idempotency).toHaveBeenCalled();
      expect(runs).toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(1);
      expect(info).not.toHaveBeenCalled();
    }
  );
});
