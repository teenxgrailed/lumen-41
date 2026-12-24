import { proTrialDays } from "../product-trial";

jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));
let ids: Record<string, string> = {};
jest.mock("@/lib/creem/config", () => ({
  getCreemProductId: ({ interval }: { interval: string }) => ids[interval],
}));

const fetchMock = jest.fn();
let n = 0;

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  process.env.CREEM_API_KEY = "test-key";
  process.env.CREEM_API_URL = "https://creem.invalid";
  /* New ids per test: a read that worked is kept for ten minutes. */
  n += 1;
  ids = { month: `prod_m${n}`, year: `prod_y${n}` };
});

/** Creem answers each product with the fields given for its interval. */
function products(month: object, year: object) {
  fetchMock.mockImplementation(async (url: URL) => {
    const id = url.pathname.split("/").pop()!;
    const fields = id.startsWith("prod_m") ? month : year;
    return { ok: true, json: async () => ({ id, ...fields }) };
  });
}

describe("proTrialDays", () => {
  it("reads the free days of each product by id", async () => {
    products({ trial_period_days: 7 }, { trial_period_days: 14 });
    await expect(proTrialDays()).resolves.toEqual({ month: 7, year: 14 });
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      `https://creem.invalid/v1/products/prod_m${n}`
    );
  });

  it("is 0 when the product has no trial", async () => {
    products({ trial_period_days: null }, {});
    await expect(proTrialDays()).resolves.toEqual({ month: 0, year: 0 });
  });

  it("is unknown for a paid trial", async () => {
    products(
      { trial_period_days: 7, trial_price: 100 },
      { trial_period_days: 7, trial_price: 0 }
    );
    await expect(proTrialDays()).resolves.toEqual({ month: null, year: 7 });
  });

  it("is unknown when Creem answers an error", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500 });
    await expect(proTrialDays()).resolves.toEqual({ month: null, year: null });
  });

  it("is unknown when the request times out, and asks again next time", async () => {
    fetchMock.mockRejectedValue(
      new DOMException("The operation timed out.", "TimeoutError")
    );
    await expect(proTrialDays()).resolves.toEqual({ month: null, year: null });
    expect(fetchMock.mock.calls[0][1].signal).toBeDefined();
    products({ trial_period_days: 7 }, { trial_period_days: 7 });
    await expect(proTrialDays()).resolves.toEqual({ month: 7, year: 7 });
  });

  it("is unknown when Creem sends another product", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ id: "prod_other", trial_period_days: 7 }),
    });
    await expect(proTrialDays()).resolves.toEqual({ month: null, year: null });
  });

  it("is unknown without a key, and asks nothing", async () => {
    delete process.env.CREEM_API_KEY;
    await expect(proTrialDays()).resolves.toEqual({ month: null, year: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
