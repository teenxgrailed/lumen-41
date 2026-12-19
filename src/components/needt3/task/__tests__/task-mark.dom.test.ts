/**
 * @jest-environment jsdom
 *
 * The one icon at the start of a task row: a brand's mark in the text colour,
 * a category the person picked, the project's emoji or a dot in its colour,
 * and nothing when the row has no mark.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { resolveTaskMark } from "@/lib/needt3/task-brand";
import { isTaskIconKey } from "@/lib/needt3/task-icon";

import { TaskMark } from "../TaskMark";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const draw = (input: Parameters<typeof resolveTaskMark>[0], done = false) =>
  act(() => {
    root.render(
      h(TaskMark, {
        mark: resolveTaskMark({ isCategory: isTaskIconKey, ...input }),
        done,
      })
    );
  });

describe("TaskMark", () => {
  it("draws a brand's mark as one path in the text colour", () => {
    draw({ title: "Post a TikTok", project: { color: "#E07A5F", icon: "🎬" } });
    const mark = host.querySelector(".tk-mark");
    expect(mark?.getAttribute("data-mark")).toBe("brand");
    expect(mark?.getAttribute("data-brand")).toBe("tiktok");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    const svg = mark?.querySelector("svg");
    expect(svg?.getAttribute("fill")).toBe("currentColor");
    expect(svg?.querySelectorAll("path")).toHaveLength(1);
    // never a second icon on the row
    expect(host.querySelectorAll(".tk-mark")).toHaveLength(1);
    expect(host.querySelector(".tk-mark-emoji")).toBeNull();
  });

  it("falls back to the project's emoji, else a dot in its colour", () => {
    draw({ title: "Post office", project: { color: "#E07A5F", icon: "🎬" } });
    expect(host.querySelector(".tk-mark-emoji")?.textContent).toBe("🎬");
    draw({ title: "Post office", project: { color: "#3D8B6E", icon: null } });
    const dot = host.querySelector<HTMLElement>(".tk-mark-dot");
    expect(dot).not.toBeNull();
    expect(dot?.style.background).toBeTruthy();
  });

  it("keeps the icon the person picked over the title's brand", () => {
    draw({ title: "Post a TikTok", icon: "telegram" });
    expect(host.querySelector(".tk-mark")?.getAttribute("data-brand")).toBe(
      "telegram"
    );
    draw({ title: "Post a TikTok", icon: "camera" });
    expect(host.querySelector(".tk-mark")?.getAttribute("data-mark")).toBe(
      "category"
    );
  });

  it("draws nothing without a mark, and hides the project on its own page", () => {
    draw({ title: "Plan the week" });
    expect(host.querySelector(".tk-mark")).toBeNull();
    draw({
      title: "Plan the week",
      project: { color: "#3D8B6E", icon: "🧥" },
      hideProject: true,
    });
    expect(host.querySelector(".tk-mark")).toBeNull();
  });

  it("keeps an empty square for a row with no mark when asked to", () => {
    const none = resolveTaskMark({ title: "Plan the week" });
    act(() => {
      root.render(h(TaskMark, { mark: none, reserve: true }));
    });
    const slot = host.querySelector(".tk-mark");
    expect(slot?.getAttribute("data-mark")).toBe("none");
    expect(slot?.childElementCount).toBe(0);
    act(() => {
      root.render(h(TaskMark, { mark: none }));
    });
    expect(host.querySelector(".tk-mark")).toBeNull();
  });

  it("marks a finished row", () => {
    draw({ title: "Reply on Instagram" }, true);
    expect(host.querySelector(".tk-mark")?.getAttribute("data-done")).toBe(
      "true"
    );
  });
});
