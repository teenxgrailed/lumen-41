/**
 * @jest-environment jsdom
 *
 * Flag home_evening_tomorrow: with nothing open in the evening, the first task
 * of tomorrow stands where "Nothing open" stood.
 */
import { act, createElement as h } from "react";

import { createRoot } from "react-dom/client";

import {
  HOME_EVENING_TOMORROW,
  UNCACHED_FLAGS,
  isKnownFeatureFlag,
} from "@/lib/feature-flags-keys";
import type { V3Task } from "@/lib/needt3/map";

import { EmptyDay, NextUpNone } from "../HomeParts";
import { tomorrowFirst } from "../derive";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// The task row drags the whole app shell in; the card under test has none.
jest.mock("@/components/needt3/task/Task", () => ({ Task: () => null }));

const TODAY = "2026-12-31";
const task = (over: Partial<V3Task>) =>
  ({
    title: "t",
    done: false,
    dueDate: null,
    scheduledStart: null,
    ...over,
  }) as V3Task;

it("is a known flag, read fresh", () => {
  expect(isKnownFeatureFlag(HOME_EVENING_TOMORROW)).toBe(true);
  expect(UNCACHED_FLAGS.has(HOME_EVENING_TOMORROW)).toBe(true);
});

it("takes the earliest open task of tomorrow, else one without a time", () => {
  const untimed = task({ title: "Call the bank", dueDate: "2027-01-01" });
  expect(tomorrowFirst([untimed], TODAY)).toEqual({
    title: "Call the bank",
    when: "Tomorrow",
    at: null,
  });
  const late = task({ title: "Gym", scheduledStart: "2027-01-01T17:00:00" });
  const early = task({
    title: "Draft",
    scheduledStart: "2027-01-01T09:00:00",
  });
  expect(tomorrowFirst([untimed, late, early], TODAY)).toEqual({
    title: "Draft",
    when: "Tomorrow · 09:00",
    at: "09:00",
  });
});

it("has nothing to say without an open task tomorrow", () => {
  expect(
    tomorrowFirst(
      [
        task({ dueDate: TODAY }),
        task({ dueDate: "2027-01-02" }),
        task({ dueDate: "2027-01-01", done: true }),
      ],
      TODAY
    )
  ).toBeNull();
});

it("NextUpNone shows tomorrow where Nothing open stood", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(h(NextUpNone, { closed: false })));
  expect(host.textContent).toContain("Nothing open");
  await act(async () =>
    root.render(
      h(NextUpNone, {
        closed: false,
        tomorrow: { title: "Draft", when: "Tomorrow · 09:00" },
      })
    )
  );
  expect(host.textContent).toContain("Draft");
  expect(host.textContent).toContain("Tomorrow · 09:00");
  expect(host.textContent).not.toContain("Nothing open");
  act(() => root.unmount());
});

it("the empty day agrees with the card above it", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const line = async (tomorrowAt?: string | null) => {
    await act(async () =>
      root.render(h(EmptyDay, { onNew: () => {}, plan: null, tomorrowAt }))
    );
    return host.querySelector(".hd-empty-line")?.textContent;
  };
  expect(await line("09:00")).toBe("Today is clear. Tomorrow starts at 09:00.");
  expect(await line(null)).toContain("A clear day.");
  expect(await line()).toContain("A clear day.");
  act(() => root.unmount());
});
