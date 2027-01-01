/**
 * @jest-environment jsdom
 */
import { act, createElement as h } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import type { V3Task } from "@/lib/needt3/map";
import { qk } from "@/lib/needt3/query-keys";

import { useLanded, useTellWhereItLanded } from "../landed";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const task = (over: Partial<V3Task> = {}) =>
  ({
    id: "t1",
    auto: true,
    dueDate: "2027-01-01",
    scheduledStart: null,
    ...over,
  }) as V3Task;

let root: Root;
let qc: QueryClient;
const say = jest.fn();
const moved = jest.fn();

function type(t: V3Task) {
  let tell!: ReturnType<typeof useTellWhereItLanded>;
  function Probe() {
    tell = useTellWhereItLanded();
    useLanded(moved);
    return null;
  }
  act(() => root.render(h(QueryClientProvider, { client: qc }, h(Probe))));
  tell(t, "2027-01-01", say);
}
const placed = (scheduledStart: string) =>
  act(() => void qc.setQueryData(qk.tasks(), [task({ scheduledStart })]));

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  qc = new QueryClient();
  qc.setQueryData(qk.tasks(), [task()]);
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  qc.clear();
  jest.useRealTimers();
});

describe("a task typed in the evening", () => {
  it("says its day once the time arrives, and the calendar hears it", () => {
    type(task());
    expect(say).not.toHaveBeenCalled();
    placed("2027-01-04T09:00");
    expect(say).toHaveBeenCalledWith("Planned for Mon 09:00");
    expect(moved).toHaveBeenCalledWith(
      expect.objectContaining({ from: "2027-01-01", day: "2027-01-04" })
    );
    placed("2027-01-05T09:00");
    expect(say).toHaveBeenCalledTimes(1);
  });

  it("is quiet when it stays on its day", () => {
    type(task());
    placed("2027-01-01T13:15");
    placed("2027-01-04T09:00");
    expect(say).not.toHaveBeenCalled();
    expect(moved).not.toHaveBeenCalled();
  });

  it("does not wait for a pinned task, one with a time, or for ever", () => {
    type(task({ auto: false }));
    type(task({ scheduledStart: "2027-01-01T20:00" }));
    placed("2027-01-04T09:00");
    expect(say).not.toHaveBeenCalled();

    qc.setQueryData(qk.tasks(), [task()]);
    type(task());
    jest.advanceTimersByTime(6_000);
    placed("2027-01-04T09:00");
    expect(say).not.toHaveBeenCalled();
  });
});
