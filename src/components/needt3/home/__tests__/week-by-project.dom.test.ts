/**
 * @jest-environment jsdom
 *
 * "Week by project" on Home: the strip, a tapped day, the month, the picker,
 * an agent's suggestion and the states. The data hooks are replaced by fixed
 * answers so only the widget's own behaviour is under test; the picture is
 * covered by tests/visual/week-by-project.spec.ts.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import type {
  DayFocusResponse,
  FocusDay,
  FocusProject,
} from "@/lib/needt3/day-focus";

import { V3PortalScope } from "../../ctx/PortalScope";
import { WeekByProject } from "../WeekByProject";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Radix positions the popover with these; jsdom has neither.
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = RO;

const push = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
jest.mock("@/lib/needt3/hooks/clock", () => ({
  useNow: () => new Date("2026-12-19T09:30:00Z"),
}));
jest.mock("@/lib/needt3/hooks/settings", () => ({
  useTimeZone: () => "Europe/Zurich",
  useWeekStartDay: () => "monday",
}));
jest.mock("@/components/needt3/root/phone-ui-context", () => ({
  usePhoneUi: () => "desktop",
}));
jest.mock("@/lib/needt3/hooks/events", () => ({
  useEvents: () => ({ data: [] }),
}));
jest.mock("@/lib/needt3/hooks/tasks", () => ({
  useTasks: () => ({ data: [] }),
}));
jest.mock("@/lib/notifications", () => ({
  notify: { info: jest.fn(), error: jest.fn() },
}));

const P = (id: string, name: string, color = "#8b6cf0"): FocusProject => ({
  id,
  name,
  color,
  icon: null,
  coverUrl: null,
});
const NEEDT = P("p1", "Needt");
const DMS = P("p2", "Demesures", "#d1622a");
const RESALE = P("p3", "Resale", "#1f9a8a");
const GERMAN = P("p4", "German B1", "#b8780f");

const apiProjects = [NEEDT, DMS, RESALE, GERMAN].map((p, i) => ({
  ...p,
  position: i,
  archived: false,
  trashedAt: null,
}));

function dayOf(date: string, over: Partial<FocusDay> = {}): FocusDay {
  return { date, planned: [], worked: [], proposed: [], ...over };
}
const WEEK: FocusDay[] = [
  dayOf("2026-12-14", { worked: [NEEDT] }),
  dayOf("2026-12-15", { worked: [NEEDT, RESALE] }),
  dayOf("2026-12-16", { worked: [DMS] }),
  dayOf("2026-12-17", {
    worked: [DMS, NEEDT],
    planned: [{ project: RESALE, source: "manual" }],
  }),
  dayOf("2026-12-18", { planned: [{ project: GERMAN, source: "manual" }] }),
  dayOf("2026-12-19", { worked: [GERMAN] }),
  dayOf("2026-12-20", {
    proposed: [
      {
        id: "sg1",
        project: RESALE,
        note: "4 open Resale tasks.",
        by: "claude",
      },
    ],
  }),
];

const mutations = {
  setFocus: jest.fn(),
  setRotation: jest.fn(),
  accept: jest.fn(),
  dismiss: jest.fn(),
};
const refetch = jest.fn();
type Query = {
  data: DayFocusResponse | null | undefined;
  isPending: boolean;
  isError: boolean;
  isSuccess: boolean;
};
let focus: Query;
let projects: { data: unknown[]; isSuccess: boolean };
const ok = (days: FocusDay[]): Query => ({
  data: { from: days[0]?.date ?? "", to: "", days, rotation: {} },
  isPending: false,
  isError: false,
  isSuccess: true,
});
jest.mock("@/lib/needt3/hooks/day-focus", () => ({
  useDayFocus: () => ({ ...focus, refetch }),
  useSetDayFocus: () => ({ mutate: mutations.setFocus }),
  useSetRotation: () => ({ mutate: mutations.setRotation }),
  useAcceptProposal: () => ({ mutate: mutations.accept }),
  useDismissProposal: () => ({ mutate: mutations.dismiss }),
}));
jest.mock("@/lib/needt3/hooks/projects", () => ({
  useProjects: () => projects,
}));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  jest.clearAllMocks();
  focus = ok(WEEK);
  projects = { data: apiProjects, isSuccess: true };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const mount = () =>
  act(() => root.render(h(V3PortalScope, null, h(WeekByProject))));
const cell = (n: number) =>
  Array.from(host.querySelectorAll<HTMLButtonElement>(".wp-day"))[n];
const byText = (text: string, scope: ParentNode = document) =>
  Array.from(scope.querySelectorAll<HTMLElement>("button")).find(
    (b) => b.textContent?.trim() === text
  );
const press = (el: HTMLElement | undefined | null) => {
  if (!el) throw new Error("nothing to press");
  act(() => el.click());
};
const label = (text: string) =>
  host.querySelector<HTMLElement>(`[aria-label="${text}"]`);
const summary = () => host.querySelector(".wp-sum")?.textContent ?? "";

describe("WeekByProject", () => {
  it("draws nothing when the server says the flag is off", () => {
    focus = { ...focus, data: null };
    mount();
    expect(host.querySelector(".wp")).toBeNull();
  });

  it("draws seven days, today selected, with labels that say what happened", () => {
    mount();
    expect(host.querySelectorAll(".wp-day")).toHaveLength(7);
    expect(cell(5).getAttribute("aria-pressed")).toBe("true");
    expect(cell(5).getAttribute("aria-label")).toContain("today");
    expect(cell(3).getAttribute("aria-label")).toBe(
      "Thursday 17 December: worked on Demesures, Needt"
    );
    expect(cell(6).getAttribute("aria-label")).toContain("suggested Resale");
  });

  it("tapping a day moves the panel to it", () => {
    mount();
    press(cell(3));
    expect(cell(3).getAttribute("aria-pressed")).toBe("true");
    expect(summary()).toContain("Thu 17");
    const text = host.querySelector(".wp-panel")?.textContent ?? "";
    expect(text).toContain("Worked on");
    expect(text).toContain("Demesures");
    expect(text).toContain("Planned");
    expect(text).toContain("Resale");
  });

  it("a past day with only a plan asks to confirm it", () => {
    mount();
    press(cell(4));
    expect(host.querySelector(".wp-panel")?.textContent).toContain(
      "Planned, not confirmed"
    );
    press(byText("Worked on this", host));
    expect(mutations.setFocus).toHaveBeenCalledWith({
      date: "2026-12-18",
      kind: "worked",
      projects: [GERMAN],
    });
  });

  it("the arrow keys walk the strip and keep the focus on the new day", () => {
    mount();
    act(() => {
      cell(5).focus();
      cell(5).dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })
      );
    });
    expect(cell(4).getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(cell(4));
  });

  it("expands to the month and back", () => {
    mount();
    expect(host.querySelector(".wp")?.getAttribute("data-wp")).toBe("week");
    press(label("Expand to month"));
    expect(host.querySelector(".wp")?.getAttribute("data-wp")).toBe("month");
    expect(host.querySelector(".wp-month")).not.toBeNull();
    press(label("Collapse to week"));
    expect(host.querySelector(".wp")?.getAttribute("data-wp")).toBe("week");
  });

  it("steps the week and comes back with Today", () => {
    mount();
    press(label("Next week"));
    expect(host.querySelector(".wp-range")?.textContent).toContain("21");
    press(byText("Today", host));
    expect(host.querySelector(".wp-range")?.textContent).toContain("14");
  });

  it("accepts and dismisses a suggestion", () => {
    mount();
    press(cell(6));
    expect(host.querySelector(".wp-sug")?.textContent).toContain("Resale");
    press(byText("Accept", host));
    expect(mutations.accept).toHaveBeenCalledWith({
      id: "sg1",
      date: "2026-12-20",
    });
    press(byText("Dismiss", host));
    expect(mutations.dismiss).toHaveBeenCalledWith({
      id: "sg1",
      date: "2026-12-20",
    });
  });

  it("the picker takes at most three projects and commits once, on Done", () => {
    mount();
    press(cell(2)); // Wed: worked Demesures
    press(byText("Edit", host));
    const boxes = () =>
      Array.from(
        document.querySelectorAll<HTMLElement>(".wkp-pick[role=checkbox]")
      );
    expect(boxes()).toHaveLength(4);
    press(boxes()[0]); // + Needt
    press(boxes()[2]); // + Resale
    expect(
      boxes().filter((b) => b.getAttribute("aria-checked") === "true")
    ).toHaveLength(3);
    press(boxes()[3]); // a fourth: refused
    expect(boxes()[3].getAttribute("aria-checked")).toBe("false");
    expect(mutations.setFocus).not.toHaveBeenCalled();
    press(byText("Done", document));
    expect(mutations.setFocus).toHaveBeenCalledTimes(1);
    expect(mutations.setFocus.mock.calls[0][0]).toMatchObject({
      date: "2026-12-16",
      kind: "worked",
    });
    expect(
      mutations.setFocus.mock.calls[0][0].projects.map(
        (p: FocusProject) => p.id
      )
    ).toEqual(["p2", "p1", "p3"]);
  });

  it("closing the picker without a change sends nothing", () => {
    mount();
    press(byText("Edit", host));
    press(byText("Done", document));
    expect(mutations.setFocus).not.toHaveBeenCalled();
  });

  it("'Repeat every Saturday' writes the rotation", () => {
    mount();
    press(cell(5)); // Sat 19: today, planned list is empty
    press(byText("Edit", host));
    press(byText("Planned", document));
    const boxes = Array.from(
      document.querySelectorAll<HTMLElement>(".wkp-pick[role=checkbox]")
    );
    press(boxes[3]); // German B1
    press(document.querySelector<HTMLElement>(".wkp-repeat"));
    press(byText("Done", document));
    expect(mutations.setFocus).toHaveBeenCalledTimes(1);
    expect(mutations.setRotation).toHaveBeenCalledWith({
      rules: { "6": [expect.objectContaining({ id: "p4" })] },
    });
  });

  it("shows a skeleton while loading, no marks invented", () => {
    focus = {
      data: undefined,
      isPending: true,
      isError: false,
      isSuccess: false,
    };
    mount();
    expect(host.querySelector(".wkm-skel")).not.toBeNull();
    expect(host.querySelector("img")).toBeNull();
  });

  it("an error offers a retry", () => {
    focus = {
      data: undefined,
      isPending: false,
      isError: true,
      isSuccess: false,
    };
    mount();
    expect(host.querySelector("[role=alert]")?.textContent).toContain(
      "Could not load your week"
    );
    press(byText("Try again", host));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("with no projects it points to creating one", () => {
    projects = { data: [], isSuccess: true };
    focus = ok(WEEK.map((d) => dayOf(d.date)));
    mount();
    expect(host.querySelector(".wp-state")?.textContent).toContain(
      "No projects yet"
    );
    press(byText("Create a project", host));
    expect(push).toHaveBeenCalledWith("/projects");
  });

  it("a day with nothing says the day stays open", () => {
    focus = ok(WEEK.map((d) => dayOf(d.date)));
    mount();
    expect(host.querySelector(".wp-note")?.textContent).toContain(
      "No focus set"
    );
  });
});
