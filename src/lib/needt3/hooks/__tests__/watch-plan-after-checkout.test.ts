import { QueryClient } from "@tanstack/react-query";

import { qk } from "@/lib/needt3/query-keys";

import {
  CHECKOUT_WATCH_EVERY_MS,
  CHECKOUT_WATCH_FOR_MS,
  type V3Plan,
  isPaidKind,
  watchPlanAfterCheckout,
} from "../plan";

const plan = (kind: V3Plan["kind"]) => ({ kind }) as V3Plan;

describe("isPaidKind", () => {
  it("is true for the three paid plans only", () => {
    expect(
      ["monthly", "yearly", "lifetime"].every((k) => isPaidKind(k as never))
    ).toBe(true);
    expect(isPaidKind("free")).toBe(false);
    expect(isPaidKind("trial")).toBe(false);
    expect(isPaidKind(undefined)).toBe(false);
  });
});

describe("watchPlanAfterCheckout", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function client(kinds: V3Plan["kind"][]) {
    const qc = new QueryClient();
    qc.setQueryData(qk.plan(), plan("trial"));
    const refetch = jest
      .spyOn(qc, "refetchQueries")
      .mockImplementation(async () => {
        const next = kinds.shift();
        if (next) qc.setQueryData(qk.plan(), plan(next));
      });
    return { qc, refetch };
  }

  it("reads the plan again until a paid plan shows up, then stops", async () => {
    const { qc, refetch } = client(["trial", "trial", "yearly"]);
    watchPlanAfterCheckout(qc);
    for (let i = 0; i < 6; i += 1) {
      await jest.advanceTimersByTimeAsync(CHECKOUT_WATCH_EVERY_MS);
    }
    expect(refetch).toHaveBeenCalledTimes(3);
  });

  it("ignores a second call while one is running", async () => {
    const { qc, refetch } = client(["trial", "trial", "trial", "yearly"]);
    watchPlanAfterCheckout(qc);
    watchPlanAfterCheckout(qc);
    await jest.advanceTimersByTimeAsync(CHECKOUT_WATCH_EVERY_MS);
    expect(refetch).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(CHECKOUT_WATCH_EVERY_MS * 4);
  });

  it("gives up after 90 seconds if the plan never changes", async () => {
    const { qc, refetch } = client([]);
    watchPlanAfterCheckout(qc);
    await jest.advanceTimersByTimeAsync(CHECKOUT_WATCH_FOR_MS + 10_000);
    const calls = refetch.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(refetch.mock.calls.length).toBe(calls);
  });
});
