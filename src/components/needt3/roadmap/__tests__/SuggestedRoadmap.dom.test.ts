/**
 * @jest-environment jsdom
 *
 * Keep as roadmap: it saves exactly the list on screen; when the save is
 * refused it reads the tasks again, says what changed and saves nothing more
 * until the person keeps the corrected list.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { ApiError } from "@/lib/needt3/hooks/core";

import { SuggestedRoadmap } from "../SuggestedRoadmap";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const tasks = { data: [] as unknown[], refetch: jest.fn() };
const make = { mutate: jest.fn(), isPending: false };

jest.mock("@/lib/needt3/hooks/tasks", () => ({
  useTasks: () => ({
    data: tasks.data,
    isLoading: false,
    refetch: tasks.refetch,
  }),
}));
jest.mock("@/lib/needt3/hooks/roadmap", () => ({
  useMakeStages: () => make,
}));
jest.mock("@/lib/needt3/hooks/settings", () => ({
  useTimeZone: () => "UTC",
}));
jest.mock("../StageAdder", () => ({ StageAdder: () => null }));

const dated = (id: string, dueDate: string, over: object = {}) => ({
  id,
  title: id,
  done: false,
  dueDate,
  blockedBy: null,
  createdAt: "2026-12-01T00:00:00Z",
  projectId: "p1",
  parts: [],
  ...over,
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  jest.useFakeTimers().setSystemTime(new Date("2026-12-21T10:00:00Z"));
  jest.clearAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
});

const render = (planPageId: string | null = null) =>
  act(() => {
    root.render(h(SuggestedRoadmap, { projectId: "p1", planPageId }));
  });
const keep = () =>
  act(() => {
    host
      .querySelector<HTMLButtonElement>("[data-rt-keep]")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

describe("Keep as roadmap", () => {
  it("sends the groups on screen, minus what was taken out", () => {
    tasks.data = [
      dated("a", "2026-12-01"),
      dated("b", "2026-12-01"),
      dated("c", "2026-12-22"),
    ];
    render();
    act(() => {
      host
        .querySelector<HTMLButtonElement>('[data-rt-take-out="b"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    keep();
    expect(make.mutate.mock.calls[0][0]).toEqual({
      groups: [
        { title: "Overdue", taskIds: ["a"] },
        { title: "This week", taskIds: ["c"] },
      ],
    });
  });

  it("a refused save reads the tasks again, says what changed and does not retry", async () => {
    tasks.data = [dated("a", "2026-12-01"), dated("c", "2026-12-22")];
    render();
    keep();
    expect(make.mutate).toHaveBeenCalledTimes(1);
    // The server refused; meanwhile "a" was completed elsewhere.
    tasks.refetch.mockResolvedValue({
      data: [
        dated("a", "2026-12-01", { done: true }),
        dated("c", "2026-12-22"),
      ],
    });
    await act(async () => {
      await make.mutate.mock.calls[0][1].onError(new ApiError(409, "changed"));
    });
    const notice = host.querySelector("[data-rt-suggest-notice]");
    expect(notice?.textContent).toContain("“a” left the list");
    expect(notice?.textContent).toContain("Nothing was saved");
    // Nothing was sent again by itself.
    expect(make.mutate).toHaveBeenCalledTimes(1);
  });

  it("any other failure says nothing more here: the one plain error is the toast", async () => {
    tasks.data = [dated("a", "2026-12-01")];
    render();
    keep();
    await act(async () => {
      await make.mutate.mock.calls[0][1].onError(new ApiError(500, "boom"));
      await make.mutate.mock.calls[0][1].onError(new Error("offline"));
    });
    expect(tasks.refetch).not.toHaveBeenCalled();
    expect(host.querySelector("[data-rt-suggest-notice]")).toBeNull();
  });

  it("a board suggestion sends the stages it showed, not the whole board", () => {
    tasks.data = [
      dated("s1", "2026-12-22", { blockedBy: null }),
      dated("s2", "2026-12-23", { blockedBy: "s1" }),
    ];
    render("pg_1");
    expect(host.querySelector('[data-rt-suggest="board"]')).not.toBeNull();
    keep();
    // The ids on screen, never `undefined` (the server would read the board again).
    expect(make.mutate.mock.calls[0][0]).toEqual(["s1", "s2"]);
  });
});
