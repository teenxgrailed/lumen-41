/**
 * @jest-environment jsdom
 *
 * A stage's menu works from the keyboard (arrows, Escape), closes on a tap
 * outside, and a removed pill hands focus to something that stays; "+N" opens
 * the tasks the roadmap does not carry.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import type { RoadmapStage } from "@/lib/needt3/roadmap-stages";

import { StageBlock } from "../RoadmapStageBlock";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const tasks = { data: [] as unknown[] };
jest.mock("@/lib/needt3/hooks/tasks", () => ({
  useTasks: () => ({ data: tasks.data }),
}));
jest.mock("next/link", () => ({
  __esModule: true,
  default: ({ children }: { children: unknown }) => children,
}));
jest.mock("../../ui/Folder", () => ({ Folder: () => null }));

const pill = (id: string, via: "linked" | "waits" = "linked") => ({
  id,
  title: id,
  done: false,
  via,
  ...(via === "linked" ? { roadmapStageId: "s1" } : {}),
});

function stage(over: Partial<RoadmapStage> = {}): RoadmapStage {
  return {
    id: "s1",
    index: 1,
    hue: "#aaa",
    number: "01",
    title: "Launch",
    status: "current",
    pills: [pill("a"), pill("b"), pill("c")],
    style: 1,
    styleSet: false,
    pinned: false,
    totalCount: 3,
    doneCount: 0,
    stepsDone: false,
    ...over,
  } as RoadmapStage;
}

const noop = () => {};
let root: Root;
let host: HTMLElement;
let onUnlink: jest.Mock;
beforeEach(() => {
  jest.clearAllMocks();
  tasks.data = [];
  onUnlink = jest.fn();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function render(s: RoadmapStage) {
  act(() =>
    root.render(
      h(
        "ul",
        null,
        h(StageBlock, {
          stage: s,
          source: "project",
          side: "left",
          first: false,
          last: false,
          busy: false,
          canAdd: true,
          adding: false,
          onPin: noop,
          onStyle: noop,
          onMove: noop,
          onClose: noop,
          onToggleAdd: noop,
          onUnlink,
        })
      )
    )
  );
}

const details = () =>
  host.querySelector("details[data-rt-menu]") as HTMLDetailsElement;
const summary = () =>
  host.querySelector("details[data-rt-menu] > summary") as HTMLElement;
const key = (el: Element, k: string) =>
  act(() => {
    el.dispatchEvent(
      new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })
    );
  });

describe("stage menu", () => {
  it("opens with ArrowDown on the button, moves with the arrows and wraps", () => {
    jest.useFakeTimers();
    render(stage());
    summary().focus();
    key(summary(), "ArrowDown");
    jest.runAllTimers();
    expect(details().open).toBe(true);
    const items = Array.from(
      host.querySelectorAll<HTMLElement>(
        'details[data-rt-menu] [role^="menuitem"]:not(:disabled)'
      )
    );
    expect(items.length).toBeGreaterThan(3);
    items[0].focus();
    key(items[0], "ArrowDown");
    expect(document.activeElement).toBe(items[1]);
    key(items[1], "ArrowUp");
    key(items[0], "ArrowUp");
    expect(document.activeElement).toBe(items[items.length - 1]);
    key(items[items.length - 1], "Home");
    expect(document.activeElement).toBe(items[0]);
    jest.useRealTimers();
  });

  it("Escape closes it and puts focus back on the button", () => {
    render(stage());
    act(() => {
      details().open = true;
    });
    const first = host.querySelector<HTMLElement>(
      'details[data-rt-menu] [role^="menuitem"]'
    )!;
    first.focus();
    key(first, "Escape");
    expect(details().open).toBe(false);
    expect(document.activeElement).toBe(summary());
  });

  it("a tap outside closes it, a tap inside does not", () => {
    render(stage());
    act(() => {
      details().open = true;
    });
    const inside = host.querySelector<HTMLElement>(
      'details[data-rt-menu] [role^="menuitem"]'
    )!;
    act(() => {
      inside.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(details().open).toBe(true);
    act(() => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(details().open).toBe(false);
  });
});

describe("removing a pill", () => {
  it("moves focus to the next pill's cross, not to the page", () => {
    render(stage());
    const crosses =
      host.querySelectorAll<HTMLButtonElement>("[data-rt-unlink]");
    crosses[0].focus();
    act(() => crosses[0].click());
    expect(onUnlink).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
    expect(document.activeElement).toBe(crosses[1]);
  });

  it("the last pill hands focus to the stage's menu button", () => {
    render(stage({ pills: [pill("a")], totalCount: 1 }));
    const cross = host.querySelector<HTMLButtonElement>("[data-rt-unlink]")!;
    cross.focus();
    act(() => cross.click());
    // Something of the stage stays focused: its controls on a desktop screen,
    // its menu button where the controls are hidden.
    const now = document.activeElement;
    expect(now).not.toBe(document.body);
    expect(host.contains(now)).toBe(true);
  });
});

describe("+N", () => {
  const many = Array.from({ length: 12 }, (_, i) => pill(`p${i}`));
  const row = (id: string, over: object = {}) => ({
    id,
    title: id,
    done: false,
    projectId: "p1",
    isMilestone: false,
    roadmapStageId: null,
    blockedBy: null,
    trashedAt: null,
    ...over,
  });
  const ids = () =>
    Array.from(host.querySelectorAll("[data-rt-pill]")).map((el) =>
      el.getAttribute("data-rt-pill")
    );

  it("opens the tasks past the ones the roadmap carries, of the stage's own project only", () => {
    tasks.data = [
      row("s1", { isMilestone: true }),
      row("extra", { roadmapStageId: "s1" }),
      row("wait", { blockedBy: "s1" }),
      row("elsewhere", { roadmapStageId: "s2" }),
      // Same stage id, other project (a stale link) and a trashed one: not counted.
      row("stale", { roadmapStageId: "s1", projectId: "other" }),
      row("gone", { roadmapStageId: "s1", trashedAt: "2026-12-01" }),
      // Waits on the stage but is a step of another live stage: not here.
      row("s2", { isMilestone: true }),
      row("moved", { blockedBy: "s1", roadmapStageId: "s2" }),
    ];
    // The roadmap counted 14: its 12 pills and the two tasks above.
    render(stage({ pills: many, totalCount: 14 }));
    expect(ids()).toHaveLength(8);
    const more = host.querySelector<HTMLElement>("[data-rt-more-toggle]")!;
    expect(more.textContent).toBe("+6");
    act(() => more.click());
    expect(ids()).toEqual(expect.arrayContaining(["p11", "extra", "wait"]));
    for (const no of ["elsewhere", "stale", "gone", "moved"])
      expect(ids()).not.toContain(no);
    // What is shown adds up to the stage's own count.
    expect(ids()).toHaveLength(14);
    expect(more.textContent).toBe("Fewer");
    act(() => more.click());
    expect(ids()).toHaveLength(8);
  });

  it("the menu (the phone's only way out) lists the linked ones past the dozen once +N is open", () => {
    tasks.data = [
      row("s1", { isMilestone: true }),
      row("extra", { roadmapStageId: "s1" }),
      row("wait", { blockedBy: "s1" }),
    ];
    render(stage({ pills: many, totalCount: 14 }));
    const taken = () =>
      Array.from(host.querySelectorAll("[data-rt-menu-unlink]")).map((el) =>
        el.getAttribute("data-rt-menu-unlink")
      );
    expect(taken()).toContain("p0");
    expect(taken()).not.toContain("extra");
    act(() =>
      host.querySelector<HTMLElement>("[data-rt-more-toggle]")!.click()
    );
    expect(taken()).toContain("extra");
    // A task that only waits has nothing to take out.
    expect(taken()).not.toContain("wait");
    act(() =>
      host.querySelector<HTMLElement>('[data-rt-menu-unlink="extra"]')!.click()
    );
    expect(onUnlink).toHaveBeenCalledWith(
      expect.objectContaining({ id: "extra", via: "linked" })
    );
  });

  it("the menu has the heading even when only the extra ones are linked", () => {
    tasks.data = [
      row("s1", { isMilestone: true }),
      row("extra", { roadmapStageId: "s1" }),
    ];
    const waits = Array.from({ length: 12 }, (_, i) => pill(`w${i}`, "waits"));
    render(stage({ pills: waits, totalCount: 13 }));
    act(() =>
      host.querySelector<HTMLElement>("[data-rt-more-toggle]")!.click()
    );
    expect(host.textContent).toContain("Take out of this stage");
    expect(host.querySelector('[data-rt-menu-unlink="extra"]')).not.toBeNull();
  });
});
