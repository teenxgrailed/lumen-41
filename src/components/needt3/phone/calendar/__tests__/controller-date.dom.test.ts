/**
 * @jest-environment jsdom
 *
 * `/calendar?date=` opens both faces on that day; a bad value is ignored.
 */
import { act, createElement as h } from "react";

import { createRoot } from "react-dom/client";

import {
  type CalendarController,
  useCalendarController,
} from "../useCalendarController";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let search = "";
jest.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
}));

function read(query: string): CalendarController {
  search = query;
  let got: CalendarController | null = null;
  function Probe() {
    got = useCalendarController();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(h(Probe)));
  act(() => root.unmount());
  return got!;
}

it("opens on the asked day, the week on its Monday", () => {
  expect(read("date=2026-10-28")).toMatchObject({
    picked: "2026-10-28",
    narrowFrom: "2026-10-28",
    weekFrom: "2026-10-26",
  });
});

it("takes the week it is told, for weeks that start on Sunday", () => {
  expect(read("date=2026-10-25&week=2026-10-25")).toMatchObject({
    picked: "2026-10-25",
    weekFrom: "2026-10-25",
  });
});

it.each(["", "date=soon", "date=2026-13-40"])("ignores %p", (query) => {
  expect(read(query)).toMatchObject({
    picked: null,
    narrowFrom: null,
    weekFrom: null,
  });
});
