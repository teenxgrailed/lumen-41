/**
 * @jest-environment jsdom
 *
 * The dialog's "In stage" row reads the roadmap only for a project that has a
 * live stage in the tasks list.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { TaskStageRow } from "../TaskStageRow";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const tasks = { data: [] as unknown[] };
const useRoadmap = jest.fn();
jest.mock("@/lib/needt3/hooks/tasks", () => ({
  useTasks: () => ({ data: tasks.data }),
}));
jest.mock("@/lib/needt3/hooks/roadmap", () => ({
  useRoadmap: (...args: unknown[]) => useRoadmap(...args),
}));

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  jest.clearAllMocks();
  useRoadmap.mockReturnValue({
    data: { stages: [{ id: "s1", number: "01", title: "Launch" }] },
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = () =>
  act(() =>
    root.render(
      h(TaskStageRow, { projectId: "p1", stageId: null, onPick: jest.fn() })
    )
  );

describe("TaskStageRow", () => {
  it("asks for no roadmap while the project has no live stage", () => {
    tasks.data = [
      { id: "s1", isMilestone: true, projectId: "p1", trashedAt: "2026-12-01" },
      { id: "s2", isMilestone: true, projectId: "other", trashedAt: null },
    ];
    render();
    expect(useRoadmap).toHaveBeenLastCalledWith("project", null);
  });

  it("reads it for a project with a live stage", () => {
    tasks.data = [
      { id: "s1", isMilestone: true, projectId: "p1", trashedAt: null },
    ];
    render();
    expect(useRoadmap).toHaveBeenLastCalledWith("project", "p1");
    expect(host.querySelector("[data-tdc-in-stage]")).not.toBeNull();
  });
});
