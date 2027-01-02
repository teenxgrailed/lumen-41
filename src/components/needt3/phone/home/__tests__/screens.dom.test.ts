/**
 * @jest-environment jsdom
 *
 * The phone Home and Calendar, mounted for real over a seeded cache: what the
 * plate says, what a tap opens, what a row's check / swipe writes, the sideways
 * swipe that pages a week (a cancel never pages, a second finger is ignored,
 * an unmount lets go), the state layer, and what an event can do.
 */
import { type FunctionComponent, act, createElement as h } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import type { V3Event, V3Task } from "@/lib/needt3/map";
import { qk } from "@/lib/needt3/query-keys";

import { HomeScreen } from "../../../home/HomeScreen";
import { usePaywallStore } from "../../../paywall/store";
import { PhoneUiProvider } from "../../../root/phone-ui-context";
import { CalendarFaces } from "../../calendar/CalendarFaces";
import type { CalendarController } from "../../calendar/useCalendarController";
import { usePhoneOverlays } from "../../overlays/store";
import { HomeFaces } from "../HomeFaces";
import type { HomeController } from "../useHomeController";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const toggle = jest.fn(() =>
  Promise.resolve({ result: null, undo: jest.fn() })
);
const mutateAsync = jest.fn((...args: unknown[]) =>
  Promise.resolve({ result: null, undo: jest.fn(), args })
);
jest.mock("@/lib/needt3/hooks/tasks", () => ({
  ...jest.requireActual("@/lib/needt3/hooks/tasks"),
  useToggleTask: () => ({ toggle, mutateAsync }),
  useUpdateTask: () => ({ mutateAsync }),
  useTrashTask: () => ({
    trash: (id: string) =>
      mutateAsync({ id, patch: { trashedAt: new Date().toISOString() } }),
  }),
  useCreateTask: () => ({ mutateAsync }),
}));

let mockHint: string | null = null;
jest.mock("@/lib/needt3/hooks/first-replan", () => ({
  ...jest.requireActual("@/lib/needt3/hooks/first-replan"),
  useFirstReplanHints: () => ({ current: mockHint, goTo: jest.fn() }),
}));

const snackMock = jest.fn<string, unknown[]>(() => "");
jest.mock("../../overlays/snack", () => ({
  ...jest.requireActual("../../overlays/snack"),
  snack: (...a: unknown[]) => snackMock(...a),
}));

const mockNotify = {
  success: jest.fn(),
  error: jest.fn(),
  warning: jest.fn(),
  info: jest.fn(),
};
jest.mock("@/lib/notifications", () => ({
  ...jest.requireActual("@/lib/notifications"),
  notify: {
    ...jest.requireActual("@/lib/notifications").notify,
    success: (...a: unknown[]) => mockNotify.success(...a),
    error: (...a: unknown[]) => mockNotify.error(...a),
    warning: (...a: unknown[]) => mockNotify.warning(...a),
    info: (...a: unknown[]) => mockNotify.info(...a),
  },
}));

const push = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

// StScreen's module reaches V3Root, which imports the CSS entry
jest.mock("../../../root/V3Root", () => ({ useDesignV3: () => true }));
jest.mock("../../../orb/AiOrb", () => ({ AiOrb: () => null }));

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const NOW = new Date("2026-09-02T14:20:00Z"); // a Wednesday
const TODAY = "2026-09-02";
const task = (id: string, o: Partial<V3Task> = {}) =>
  ({
    id,
    title: `Task ${id}`,
    notes: null,
    done: false,
    status: "todo",
    projectId: null,
    dueDate: TODAY,
    scheduledStart: null,
    scheduledEnd: null,
    estimatedMinutes: null,
    isFixed: false,
    noSlot: false,
    trashedAt: null,
    parts: [],
    waits: [],
    updatedAt: null,
    ...o,
  }) as unknown as V3Task;
const event = (id: string, o: Partial<V3Event> = {}): V3Event => ({
  id,
  title: `Event ${id}`,
  startAt: `${TODAY}T14:00`,
  endAt: `${TODAY}T15:00`,
  isAllDay: false,
  calendarId: "c1",
  source: "needt",
  externalId: null,
  ...o,
});

const TASKS = [
  task("late", { dueDate: "2026-09-01", title: "Pay the invoice" }),
  task("am", { scheduledStart: `${TODAY}T09:00`, title: "Standup notes" }),
  task("pm", {
    scheduledStart: `${TODAY}T14:30`,
    estimatedMinutes: 30,
    title: "Call Anna",
  }),
  task("inbox", { dueDate: null, title: "Buy stamps" }),
  task("doneNow", { done: true, title: "Water plants" }),
];
const EVENTS = [event("e1", { title: "Planning" })];

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
let fetchMock: jest.Mock;

function pointer(
  type: string,
  p: { x?: number; y?: number; id?: number } = {}
) {
  const e = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: p.x ?? 0,
    clientY: p.y ?? 0,
  });
  Object.defineProperty(e, "pointerId", { value: p.id ?? 1 });
  Object.defineProperty(e, "pointerType", { value: "touch" });
  return e;
}
const fire = (el: Element | Window, type: string, p = {}) =>
  act(() => {
    el.dispatchEvent(pointer(type, p));
  });
const click = (el: Element) =>
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
const q = <T extends Element>(sel: string) => host.querySelector<T>(sel)!;
const qa = (sel: string) => Array.from(host.querySelectorAll(sel));

/** The Starter game's card: hidden unless a test wants it. */
const starter = (eligible: boolean) =>
  client.setQueryData(qk.starterGame(), {
    hiddenUntil: null,
    neverShow: false,
    hidden: !eligible,
    openTasks: 0,
    eligible,
    canPlay: true,
  });

const seed = (tasks: V3Task[] | undefined = TASKS) => {
  starter(false);
  client.setQueryData(qk.settings(), {
    theme: "light",
    defaultView: "week",
    timeZone: "UTC",
    weekStartDay: "monday",
    timeFormat: "24h",
    prefs: {},
  });
  if (tasks) client.setQueryData(qk.tasks({}), tasks);
  // the plan has answered (none yet): the day's counts wait for it
  client.setQueryData(qk.dayPlan(TODAY), {
    date: TODAY,
    plan: null,
    settings: {},
    needsDecision: [],
    limitSuggestion: null,
  });
  client.setQueryData(qk.projects(), []);
  client.setQueryData(qk.habits(), [
    {
      id: "h1",
      title: "Stretch",
      projectId: null,
      color: null,
      icon: null,
      schedule: { time: null, perWeek: null },
      archivedAt: null,
    },
  ]);
  client.setQueryData(qk.checkins(), []);
  client.setQueryData(
    qk.events({ from: "2026-08-31", to: "2026-10-12" }),
    EVENTS
  );
  client.setQueryData(
    [...qk.events(), "calendars"],
    [{ id: "c1", name: "Work", type: "LOCAL", enabled: true }]
  );
};

// The route components, as the frame draws them: a face switch over a stub
// desktop face, under the frame's phone-ui context.
// The stub desktop faces are stateful the way the real ones are: all their
// state is the route's controller (HomeScreen / CalendarCraft destructure the
// same fields), so what they show is what the controller kept.
const Btn = (id: string, text: string, onClick: () => void) =>
  h("button", { type: "button", "data-d": id, onClick }, text);
const DeskHome = ({ ctl }: { ctl: HomeController }) =>
  h(
    "div",
    { "data-desktop": "" },
    Btn("tab", ctl.tab, () => ctl.setTab(ctl.tab === "day" ? "week" : "day")),
    Btn("late", String(!!ctl.fold.late), ctl.flip("late")),
    Btn("done", String(!!ctl.fold.done), ctl.flip("done")),
    Btn("skip", ctl.skipped.join(), () => ctl.setSkipped((x) => [...x, "x"])),
    Btn("leaving", Object.keys(ctl.leaving).join(), () =>
      ctl.completion.check({ id: "a", done: false, title: "A" })
    )
  );
const DeskCal = ({ ctl }: { ctl: CalendarController }) =>
  h(
    "div",
    { "data-desktop": "" },
    Btn("week", String(ctl.weekFrom), () => ctl.setWeekFrom("2026-09-14")),
    Btn("view", String(ctl.viewLocal), () => ctl.setViewLocal("days")),
    Btn("draft", ctl.draft ? ctl.draft.date : "", () =>
      ctl.setDraft({ date: TODAY, at: 10, key: 1 })
    )
  );
const PhoneHome = () =>
  h(HomeFaces, { desktop: (ctl: HomeController) => h(DeskHome, { ctl }) });
const PhoneHomeV2 = () =>
  h(HomeFaces, {
    v2: true,
    desktop: (ctl: HomeController) => h(DeskHome, { ctl }),
  });
const PhoneHomeOff = () =>
  h(HomeFaces, {
    v2: false,
    desktop: (ctl: HomeController) => h(DeskHome, { ctl }),
  });
const DesktopV2Off = () => h(HomeScreen, { v2: false });
const DesktopV2On = () => h(HomeScreen, { v2: true });
const PhoneCalendar = () =>
  h(CalendarFaces, {
    desktop: (ctl: CalendarController) => h(DeskCal, { ctl }),
  });
const render = (screen: FunctionComponent, ui: "phone" | "desktop") =>
  root.render(
    h(
      QueryClientProvider,
      { client },
      h(PhoneUiProvider, { value: ui }, h(screen))
    )
  );
const mount = (screen: FunctionComponent, ui: "phone" | "desktop" = "phone") =>
  act(() => render(screen, ui));
/** The window crosses 700 px: same tree, another face. */
const swap = (screen: FunctionComponent, ui: "phone" | "desktop") =>
  act(() => render(screen, ui));

beforeEach(() => {
  jest.useFakeTimers({
    now: NOW,
    doNotFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "setImmediate",
      "clearImmediate",
      "nextTick",
      "queueMicrotask",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "requestIdleCallback",
      "cancelIdleCallback",
      "performance",
    ],
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches: query.includes("reduce"), // reduced motion: rows leave at once
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }),
  });
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = RO;
  jest
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockImplementation(() => null);
  // a request that never comes back: a query with no data stays pending
  fetchMock = jest.fn(() => new Promise<never>(() => {}));
  (globalThis as { fetch?: unknown }).fetch = fetchMock;
  toggle.mockClear();
  mutateAsync.mockClear();
  usePhoneOverlays.setState({
    taskId: null,
    taskSeed: null,
    event: null,
    newEvent: null,
  });
  client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  seed();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  delete (globalThis as { fetch?: unknown }).fetch;
  act(() => root.unmount());
  host.remove();
  client.clear();
});

/** Home asks for today's events (phone: a day, desktop: eight days). */
const seedHomeEvents = (list: V3Event[]) => {
  client.setQueryData(qk.events({ from: TODAY, to: "2026-09-03" }), list);
  client.setQueryData(qk.events({ from: TODAY, to: "2026-09-10" }), list);
};

describe("Home v2 on the phone", () => {
  beforeEach(() => seedHomeEvents(EVENTS));

  const rows = () =>
    qa("[data-pk-row]").map((r) => r.getAttribute("data-pk-row"));

  it("v2 off is the old path: overdue plate, an Overdue section, no v2 row", () => {
    mount(PhoneHomeOff);
    expect(q("[data-ha-card]").getAttribute("data-ha-card")).toBe("late");
    expect(host.querySelector("[data-hv2-late]")).toBeNull();
    expect(rows()).toEqual(["am", "pm", "inbox"]);
  });

  it("a running event is the Now card and no task leaves the lists", () => {
    mount(PhoneHomeV2);
    expect(q(".ha-hl .ha-kicker").textContent).toBe("Now");
    expect(q(".ha-hl-title").textContent).toContain("Planning");
    expect(host.querySelector("[data-hv2-open-calendar]")).not.toBeNull();
    // the overdue task is NOT lost: it is the one row, closed
    expect(q("[data-hv2-late]").textContent).toContain("1 overdue");
    expect(rows()).toEqual(["am", "pm", "inbox"]);
    click(q("[data-hv2-late-toggle]"));
    expect(rows()).toEqual(["am", "pm", "late", "inbox"]);
  });

  it("the Now task leaves the lists, the old overdue-first pick does not", () => {
    seedHomeEvents([]);
    mount(PhoneHomeV2);
    // 14:30 is the next timed task
    expect(q("[data-ha-card]").getAttribute("data-ha-card")).toBe("pm");
    expect(q("[data-hv2-late]").textContent).toContain("1 overdue");
    expect(rows()).toEqual(["am", "inbox"]);
  });

  it("when overdue is all there is, it never takes the card; the row holds all of it", () => {
    seedHomeEvents([]);
    client.setQueryData(qk.tasks({}), [
      task("a", { dueDate: "2026-08-30", title: "Oldest" }),
      task("b", { dueDate: "2026-08-31", title: "Older" }),
    ]);
    mount(PhoneHomeV2);
    expect(host.querySelector("[data-ha-card]")).toBeNull();
    expect(q("[data-hv2-late]").textContent).toContain("2 overdue");
    click(q("[data-hv2-late-toggle]"));
    expect(rows()).toEqual(["a", "b"]);
  });

  it("one chronological list, a collapsed Anytime row, no habit pills, notes or week card", () => {
    seedHomeEvents([]);
    client.setQueryData(qk.tasks({}), [
      task("am", { scheduledStart: `${TODAY}T09:00`, title: "Standup notes" }),
      task("pm", { scheduledStart: `${TODAY}T14:30`, title: "Call Anna" }),
      task("any", { title: "Whenever" }),
    ]);
    mount(PhoneHomeV2);
    expect(
      host.querySelector("[data-hv2-list] [data-pk-row=am]")
    ).not.toBeNull();
    expect(host.textContent).not.toContain("Morning");
    expect(host.textContent).not.toContain("Afternoon");
    expect(q("[data-hv2-list]").textContent).not.toContain("Whenever");
    expect(host.textContent).toContain("Anytime");
    expect(rows()).not.toContain("any");
    expect(host.textContent).not.toContain("Stretch");
    expect(host.querySelector("[data-v2p-count]")).toBeNull();
    expect(host.querySelector("[data-v2p-notes]")).toBeNull();
    expect(q("[data-hv2-count]").getAttribute("data-hv2-count")).toBe("0/3");
  });

  it("Anytime is open when nothing on the day has a time", () => {
    seedHomeEvents([]);
    client.setQueryData(qk.tasks({}), [
      task("any1", { title: "Whenever" }),
      task("any2", { title: "Sometime" }),
      task("any3", { title: "Later on" }),
    ]);
    mount(PhoneHomeV2);
    expect(host.textContent).toContain("Anytime");
    // One of them may lead as the Next card; the rest are rows, not folded away.
    expect(
      rows().filter((id) => id?.startsWith("any")).length
    ).toBeGreaterThanOrEqual(2);
  });

  it("a task handed to a bot stays out of Home until the setting is on", () => {
    seedHomeEvents([]);
    client.setQueryData(qk.tasks({}), [
      task("own", { title: "Whenever" }),
      task("own2", { title: "Sometime" }),
      task("own3", { title: "Later on" }),
      task("bot", { title: "[grok:Needt Social] Post: IG, X, Threads" }),
    ]);
    mount(PhoneHomeV2);
    expect(rows().some((id) => id?.startsWith("own"))).toBe(true);
    expect(rows()).not.toContain("bot");
    expect(host.textContent).not.toContain("Needt Social");
  });

  it("morning tasks that passed become one line with Reschedule", () => {
    seedHomeEvents([]);
    client.setQueryData(qk.tasks({}), [
      task("am", { scheduledStart: `${TODAY}T09:00`, auto: true }),
      task("pm", { scheduledStart: `${TODAY}T14:30` }),
    ]);
    mount(PhoneHomeV2);
    // 14:20: the 09:00 auto-scheduled task is behind us by more than an hour
    expect(q("[data-hv2-missed]").textContent).toContain(
      "1 task from earlier today"
    );
    expect(q("[data-hv2-missed-go]").textContent).toBe("\u2192 open slots");
  });

  it("a task due today does not say Due on Today", () => {
    seedHomeEvents([]);
    mount(PhoneHomeV2);
    expect(q("[data-pk-row=am]").textContent).not.toContain("Due");
  });

  it("the day's highlight is the Now card, over the running event; Skip falls through", () => {
    client.setQueryData(qk.highlight(TODAY), { date: TODAY, taskId: "pm" });
    mount(PhoneHomeV2);
    expect(q(".ha-hl .ha-kicker").textContent).toBe("Highlight");
    expect(q(".ha-hl-title").textContent).toBe("Call Anna");
    expect(q(".ha-hl-time").textContent).toBe("14:30");
    click(q("[data-ha-skip]"));
    expect(q(".ha-hl .ha-kicker").textContent).toBe("Now");
    expect(q(".ha-hl-title").textContent).toContain("Planning");
  });

  it("a first-replan hold draws no Now card and no task leaves the rows", () => {
    mockHint = "sample";
    try {
      seedHomeEvents([]);
      mount(PhoneHomeV2);
      expect(host.querySelector(".ha-hl")).toBeNull();
      expect(rows()).toEqual(["am", "pm", "inbox"]);
      expect(q("[data-hv2-late]").textContent).toContain("1 overdue");
    } finally {
      mockHint = null;
    }
  });

  it("a closed day keeps every overdue task in the one row, count included", () => {
    seedHomeEvents([]);
    client.setQueryData(qk.tasks({}), [
      task("late", { dueDate: "2026-09-01", title: "Pay the invoice" }),
      task("d", { done: true, scheduledStart: `${TODAY}T09:00` }),
    ]);
    mount(PhoneHomeV2);
    expect(host.querySelector("[data-ha-hl]")).toBeNull();
    expect(q("[data-hv2-late]").textContent).toContain("1 overdue");
    click(q("[data-hv2-late-toggle]"));
    expect(rows()).toContain("late");
  });

  it("asks for no highlight suggestion (no AI action) while v2 is on", async () => {
    mount(PhoneHomeV2);
    await flush();
    expect(
      fetchMock.mock.calls.some((c) =>
        String(c[0]).includes("highlight-suggestions")
      )
    ).toBe(false);
  });
});

describe("Keep for tasks from earlier today (scoped replan)", () => {
  const API = "/api/tasks/reschedule-preview";
  const answer = (status: number, body: unknown) =>
    Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      statusText: "x",
      headers: new Headers(),
      text: async () => JSON.stringify(body),
    });
  const PREVIEW = {
    changes: [
      {
        taskId: "am",
        title: "Standup notes",
        toStart: `${TODAY}T15:00:00.000Z`,
        toEnd: `${TODAY}T15:30:00.000Z`,
        explanation: "Missed at 09:00",
        reason: "missed",
      },
    ],
    unscheduled: [{ taskId: "big", title: "Big one", reason: "no_room" }],
    skipped: [
      { taskId: "z", title: "Skipped thing", explanation: "Pinned in place" },
    ],
    previewToken: "p1",
  };
  /** The posts to the reschedule preview, in order, as their bodies. */
  const posts = () =>
    fetchMock.mock.calls
      .filter((c) => c[0] === API)
      .map((c) => JSON.parse((c[1] as RequestInit).body as string));
  const respond = (
    preview: () => Promise<unknown> = () => answer(200, PREVIEW)
  ) =>
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url !== API) return new Promise<never>(() => {});
      const { action } = JSON.parse(init!.body as string);
      if (action === "preview") return preview();
      if (action === "apply") {
        return answer(200, { changes: PREVIEW.changes, undoToken: "u1" });
      }
      return answer(200, { changes: [] });
    });

  beforeEach(() => {
    Object.values(mockNotify).forEach((fn) => fn.mockClear());
    seedHomeEvents([]);
    client.setQueryData(qk.tasks({}), [
      task("am", { scheduledStart: `${TODAY}T09:00`, auto: true }),
      task("pm", { scheduledStart: `${TODAY}T14:30` }),
    ]);
    respond();
  });

  const faces: [string, FunctionComponent, "phone" | "desktop"][] = [
    ["phone", PhoneHomeV2, "phone"],
    ["desktop", DesktopV2On, "desktop"],
  ];

  describe.each(faces)("on the %s", (_name, screen, ui) => {
    it("the line reads N tasks from earlier today, then open slots", () => {
      mount(screen, ui);
      expect(q("[data-hv2-missed]").textContent).toContain(
        "1 task from earlier today"
      );
      expect(q("[data-hv2-missed-go]").textContent).toContain("open slots");
      expect(host.querySelector("[data-hv2-missed-prev]")).toBeNull();
    });

    it("pressing it previews with the missed ids and shows changes and what did not fit, not skipped", async () => {
      mount(screen, ui);
      click(q("[data-hv2-missed-go]"));
      await flush();
      expect(posts()).toEqual([
        { action: "preview", via: "fill", taskIds: ["am"] },
      ]);
      const prev = q("[data-hv2-missed-prev]");
      expect(prev.textContent).toContain("Standup notes");
      expect(prev.textContent).toContain("Today 15:00");
      expect(prev.textContent).toContain("Missed at 09:00");
      expect(prev.textContent).toContain("Big one");
      expect(prev.textContent).toContain("Didn't fit today");
      expect(prev.textContent).not.toContain("Skipped thing");
      expect(prev.textContent).not.toContain("Pinned in place");
      // nothing moved yet
      expect(posts().some((b) => b.action === "apply")).toBe(false);
    });

    it("Keep applies, says Moved 1 task with Undo, and Undo calls undo", async () => {
      mount(screen, ui);
      click(q("[data-hv2-missed-go]"));
      await flush();
      click(q("[data-hv2-missed-keep]"));
      await flush();
      expect(posts()[1]).toEqual({ action: "apply", token: "p1", via: "fill" });
      expect(mockNotify.success).toHaveBeenCalledTimes(1);
      const [text, opts] = mockNotify.success.mock.calls[0];
      expect(text).toBe("Moved 1 task");
      expect(opts.action.label).toBe("Undo");
      expect(host.querySelector("[data-hv2-missed-prev]")).toBeNull();
      opts.action.onClick();
      await flush();
      expect(posts()[2]).toEqual({ action: "undo", token: "u1", via: "fill" });
      expect(mockNotify.success).toHaveBeenLastCalledWith("Put back");
    });

    it("Dismiss closes the preview and moves nothing", async () => {
      mount(screen, ui);
      click(q("[data-hv2-missed-go]"));
      await flush();
      click(q("[data-hv2-missed-dismiss]"));
      expect(host.querySelector("[data-hv2-missed-prev]")).toBeNull();
      expect(posts().map((b) => b.action)).toEqual(["preview"]);
    });

    it("a 429 says Could not and shows nothing", async () => {
      respond(() => answer(429, { error: "Too many requests" }));
      mount(screen, ui);
      click(q("[data-hv2-missed-go]"));
      await flush();
      expect(mockNotify.error).toHaveBeenCalledTimes(1);
      expect(String(mockNotify.error.mock.calls[0][0])).toMatch(/^Could not/);
      expect(host.querySelector("[data-hv2-missed-prev]")).toBeNull();
      expect(posts().map((b) => b.action)).toEqual(["preview"]);
    });

    it("a failed apply says Could not and nothing is reported as moved", async () => {
      fetchMock.mockImplementation((url: string, init?: RequestInit) => {
        if (url !== API) return new Promise<never>(() => {});
        const { action } = JSON.parse(init!.body as string);
        return action === "preview"
          ? answer(200, PREVIEW)
          : answer(500, { error: "boom" });
      });
      mount(screen, ui);
      click(q("[data-hv2-missed-go]"));
      await flush();
      click(q("[data-hv2-missed-keep]"));
      await flush();
      expect(String(mockNotify.error.mock.calls[0][0])).toMatch(/^Could not/);
      expect(mockNotify.success).not.toHaveBeenCalled();
      expect(host.querySelector("[data-hv2-missed-prev]")).toBeNull();
    });
  });
});

describe("Home v2 on the desktop", () => {
  beforeEach(() => seedHomeEvents(EVENTS));

  it("flag off: the current Home, with its Next up card and Overdue fold", () => {
    mount(DesktopV2Off, "desktop");
    expect(host.querySelector("[data-hv2-now]")).toBeNull();
    expect(host.querySelector("[data-hv2-late]")).toBeNull();
    expect(host.querySelector("[data-hd-cards]")).not.toBeNull();
    expect(host.querySelector(".hd-fold-title.is-late")).not.toBeNull();
  });

  it("flag on: a set highlight is the Now card", () => {
    client.setQueryData(qk.highlight(TODAY), { date: TODAY, taskId: "pm" });
    mount(DesktopV2On, "desktop");
    expect(q("[data-hv2-now] .ha-kicker").textContent).toBe("Highlight");
    expect(q("[data-hv2-now] .ha-hl-title").textContent).toBe("Call Anna");
  });

  it("flag on: the Now card and one overdue row", () => {
    mount(DesktopV2On, "desktop");
    expect(host.querySelector("[data-hv2-now]")).not.toBeNull();
    expect(q("[data-hv2-late]").textContent).toContain("1 overdue");
    expect(host.querySelector(".hd-fold-title.is-late")).toBeNull();
  });
});

describe("Home", () => {
  it("the overdue task is on the plate; the rest are rows under the plate", () => {
    mount(PhoneHome);
    expect(q("[data-ha-card]").getAttribute("data-ha-card")).toBe("late");
    expect(q(".ha-hl .ha-kicker").textContent).toBe("Overdue");
    expect(q(".ha-hl-sub").textContent).toBe("Overdue since 1 Sep");
    const rows = qa("[data-pk-row]").map((r) => r.getAttribute("data-pk-row"));
    expect(rows).toEqual(["am", "pm", "inbox"]);
    expect(q("[data-v2p-count]").getAttribute("data-v2p-count")).toBe("1/3");
    expect(host.textContent).toContain("Wednesday, 2 September · week 36");
  });

  it("draws the plain Today even when a plan for today exists (the plan is desktop-only)", async () => {
    act(() => {
      client.setQueryData(qk.dayPlan(TODAY), {
        date: TODAY,
        plan: {
          date: TODAY,
          status: "open",
          taskCount: 1,
          items: [{ taskId: "am" }],
        },
        settings: {},
        needsDecision: [],
        limitSuggestion: null,
      });
    });
    mount(PhoneHome);
    await flush();
    expect(host.querySelector(".dp-screen")).toBeNull();
    expect(q("[data-v2p-count]").getAttribute("data-v2p-count")).toBe("1/3");
    // home_v2: the same plain Today, and the Now card is the live sky plate
    // (no solid project plate)
    mount(PhoneHomeV2);
    await flush();
    expect(host.querySelector(".dp-screen")).toBeNull();
    expect(q("[data-ha-card]")).not.toBeNull();
    expect(host.querySelector("[data-dp-plate]")).toBeNull();
  });

  it("the title opens the task sheet; a row opens it too", () => {
    mount(PhoneHome);
    click(q(".ha-hl-open"));
    expect(usePhoneOverlays.getState().taskId).toBe("late");
    click(q('[data-pk-row="pm"] .pk-row-open'));
    expect(usePhoneOverlays.getState().taskId).toBe("pm");
  });

  it("Skip hands the plate on; Done on a row's ring closes it (reduced motion: at once)", async () => {
    mount(PhoneHome);
    click(q("[data-ha-skip]"));
    expect(q("[data-ha-card]").getAttribute("data-ha-card")).toBe("am");
    click(q('[data-pk-row="pm"] .pk-check'));
    await flush();
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(toggle.mock.calls[0]).toEqual([
      expect.objectContaining({ id: "pm" }),
    ]);
  });

  it("Move to today moves every overdue task, each on its own", async () => {
    client.setQueryData(qk.tasks({}), [
      ...TASKS,
      task("late2", { dueDate: "2026-08-30" }),
    ]);
    mount(PhoneHome);
    click(q(".pk-sec .pk-btn.is-chip"));
    await flush();
    expect(mutateAsync).toHaveBeenCalledTimes(2);
    const ids = mutateAsync.mock.calls.map((c) => (c[0] as { id: string }).id);
    expect(ids.sort()).toEqual(["late", "late2"]);
    expect(mutateAsync.mock.calls[0][0]).toMatchObject({
      patch: { dueDate: TODAY },
    });
  });

  it("a swipe cancelled by the browser writes nothing", () => {
    mount(PhoneHome);
    const open = q<HTMLElement>('[data-pk-row="pm"] .pk-row-open');
    fire(open, "pointerdown", { x: 200, y: 10 });
    fire(window, "pointermove", { x: 40, y: 12 });
    fire(window, "pointercancel");
    fire(window, "pointerup", { x: 40, y: 12 });
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(toggle).not.toHaveBeenCalled();
  });

  it("a swipe left shows Schedule and Delete and writes nothing yet", async () => {
    mount(PhoneHome);
    const open = q<HTMLElement>('[data-pk-row="pm"] .pk-row-open');
    fire(open, "pointerdown", { x: 300, y: 10 });
    fire(window, "pointermove", { x: 150, y: 12 });
    fire(window, "pointerup", { x: 150, y: 12 });
    await flush();
    expect(qa('[data-pk-row="pm"] .pk-act').map((b) => b.textContent)).toEqual([
      "Schedule",
      "Delete",
    ]);
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("Delete from the swipe moves the task to Trash", async () => {
    mount(PhoneHome);
    const open = q<HTMLElement>('[data-pk-row="pm"] .pk-row-open');
    fire(open, "pointerdown", { x: 300, y: 10 });
    fire(window, "pointermove", { x: 150, y: 12 });
    fire(window, "pointerup", { x: 150, y: 12 });
    // a tap comes later than the swipe's own click-swallow window
    jest.spyOn(performance, "now").mockReturnValue(performance.now() + 5000);
    click(q('[data-pk-row="pm"] .pk-act.is-delete'));
    await flush();
    expect(mutateAsync).toHaveBeenCalledWith({
      id: "pm",
      patch: { trashedAt: expect.any(String) },
    });
  });

  it("a row of habit circles sits under the date and ticks today", async () => {
    mount(PhoneHome);
    const dot = q('[data-ha-habit="h1"]');
    expect(dot.getAttribute("aria-pressed")).toBe("false");
    expect(dot.textContent).toContain("S");
    click(dot);
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/habits/h1/completions/today",
      expect.objectContaining({ method: "PUT" })
    );
    expect(q('[data-ha-habit="h1"]').getAttribute("aria-pressed")).toBe("true");
  });

  it("has no second, collapsible Habits section any more", () => {
    mount(PhoneHome);
    expect(qa(".v2p-habits, [data-v2p-habit]")).toHaveLength(0);
  });

  it("draws no habit row when there are no habits", () => {
    client.setQueryData(qk.habits(), []);
    mount(PhoneHome);
    expect(qa(".ha-habits")).toHaveLength(0);
  });

  it("the day's highlight is a card of its own, lifted out of the rows", async () => {
    client.setQueryData(qk.highlight(TODAY), { date: TODAY, taskId: "pm" });
    mount(PhoneHome);
    expect(q('[data-ha-hl="set"]')).toBeTruthy();
    expect(q("[data-ha-card]").getAttribute("data-ha-card")).toBe("pm");
    expect(q(".ha-hl-title").textContent).toBe("Call Anna");
    // not again on the plate or in the day's rows
    expect(host.textContent?.match(/Call Anna/g)).toHaveLength(1);
    click(q("[data-ha-done]"));
    await flush();
    expect(toggle).toHaveBeenCalled();
  });

  it("draws no highlight card when none is set", () => {
    mount(PhoneHome);
    expect(qa('[data-ha-hl="set"]')).toHaveLength(0);
  });

  it("a small This week card sits at the bottom and opens the stats", async () => {
    const days = Array.from({ length: 7 }, (_, i) => ({
      date: `2026-08-${27 + i > 31 ? "0" + (27 + i - 31) : 27 + i}`,
      done: i === 3 ? 4 : 0,
      focusMinutes: 0,
    }));
    client.setQueryData([...qk.stats("week"), 1], {
      range: "week",
      from: days[0]?.date,
      to: days[6]?.date,
      timeZone: "UTC",
      total: 4,
      days,
      bestDay: days[3]?.date,
      byProject: [],
      byWeekday: [],
      bestWeekday: null,
      focusMinutes: null,
      focusSessions: 0,
    });
    mount(PhoneHome);
    expect(q("[data-st-total]").getAttribute("data-st-total")).toBe("4");
    expect(qa("[data-st-bar]")).toHaveLength(7);
    click(q("[data-st-card]"));
    await flush();
    expect(qa('[data-st-range="month"]')).toHaveLength(1);
  });

  it("draws no stats card before there is anything to show", () => {
    mount(PhoneHome);
    expect(qa("[data-st-card]")).toHaveLength(0);
  });

  it("loading and error come in the body, under the screen's own header", () => {
    client.removeQueries({ queryKey: qk.tasks({}) });
    mount(PhoneHome);
    expect(q("[data-p5-state]").getAttribute("data-p5-state")).toBe("loading");
    expect(host.textContent).toContain("Today");
    expect(qa("[data-ha-card]")).toHaveLength(0);
  });

  it("a failed load says so with Retry, and Retry asks again", async () => {
    client.removeQueries({ queryKey: qk.tasks({}) });
    fetchMock.mockImplementation(() =>
      Promise.resolve({
        ok: false,
        status: 500,
        statusText: "down",
        text: async () => "",
      })
    );
    mount(PhoneHome);
    await flush();
    expect(q("[data-p5-state]").getAttribute("data-p5-state")).toBe("error");
    const asked = fetchMock.mock.calls.length;
    click(q("[data-st-retry]"));
    await flush();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(asked);
  });

  it("a clear day says so", () => {
    client.setQueryData(qk.tasks({}), []);
    mount(PhoneHome);
    expect(host.textContent).toContain("A clear day.");
  });

  it("the Starter game's card takes the clear day's place", () => {
    client.setQueryData(qk.tasks({}), []);
    starter(true);
    mount(PhoneHome);
    expect(q("[data-sg-entry]").getAttribute("data-sg-entry")).toBe("home");
    expect(host.textContent).toContain("Sort out your day");
    expect(host.textContent).not.toContain("A clear day.");
  });

  it("waits for the card's answer before saying the day is clear", () => {
    client.setQueryData(qk.tasks({}), []);
    client.removeQueries({ queryKey: qk.starterGame() });
    mount(PhoneHome);
    expect(host.textContent).not.toContain("A clear day.");
  });

  it("Notes for the day opens today's note once it exists", async () => {
    client.setQueryData(qk.dailyNote(TODAY), true);
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            pages: [{ id: "note1", title: "Daily note · 2 September 2026" }],
          }),
        url,
      })
    );
    await mount(PhoneHome);
    const line = q<HTMLButtonElement>("[data-v2p-notes]");
    expect(line.textContent).toBe("Open today’s note");
    await click(line);
    await flush();
    expect(push).toHaveBeenCalledWith("/pages/note1");
  });

  it("the line says Notes for the day before there is a note", async () => {
    client.setQueryData(qk.dailyNote(TODAY), false);
    await mount(PhoneHome);
    expect(q("[data-v2p-notes]").textContent).toBe("Notes for the day…");
  });
});

describe("Calendar", () => {
  const calTasks = [
    task("t1", {
      scheduledStart: `${TODAY}T14:30`,
      estimatedMinutes: 60,
      title: "Write brief",
    }),
    task("t2", { scheduledStart: `${TODAY}T09:00`, estimatedMinutes: 30 }),
    task("loose", { title: "Reply to Sam" }),
  ];
  beforeEach(() => client.setQueryData(qk.tasks({}), calTasks));
  const selected = () =>
    q('[role="tab"][aria-selected="true"]').getAttribute("data-v2p-day");

  it("today: the event on now is the plate, the clash is marked on both, the past folds", () => {
    mount(PhoneCalendar);
    expect(q("[data-v2p-plate]").getAttribute("data-v2p-plate")).toBe("e1");
    expect(q(".v2p-next-label").textContent).toBe("Now");
    expect(q(".v2p-next-when").textContent).toBe("until 15:00");
    expect(host.textContent).toContain("Overlaps · Write brief");
    expect(q("[data-v2p-clash=t1]").textContent).toContain("Planning");
    expect(host.textContent).toContain("1 overlap");
    expect(qa("[data-v2p-earlier]")).toHaveLength(0); // folded
    expect(selected()).toBe(TODAY);
    expect(q(".pk-title").textContent).toBe("September");
  });

  it("the header is one row: the month with its ▾ and Day | Month, no calendar glyph with a date", () => {
    mount(PhoneCalendar);
    // the glyph tile drew a calendar with a day number that was not today's
    expect(qa("[data-pk-glyph]")).toHaveLength(0);
    expect(qa(".pk-sub")).toHaveLength(0);
    expect(qa(".pk-head-row")).toHaveLength(1);
    const row = q(".pk-head-row");
    expect(row.querySelector("[data-v2p-month-menu]")).not.toBeNull();
    expect(qa("[data-v2p-view-btn]").map((b) => b.textContent)).toEqual([
      "Day",
      "Month",
    ]);
    // nothing in the title row or the day heading makes an event or keeps time
    expect(qa(".v2p-dayhead [data-p5-new-event]")).toHaveLength(0);
    expect(qa(".v2p-dayhead [data-p5-personal]")).toHaveLength(0);
    expect(host.textContent).not.toContain("Personal");
  });

  it("the ▾ menu has no Keep time for you while the presets are hidden", () => {
    mount(PhoneCalendar);
    click(q("[data-v2p-month-menu]"));
    const menu = q("[data-v2p-calmenu]");
    expect(menu.textContent).toContain("Add event");
    expect(menu.textContent).not.toContain("Keep time for you");
    expect(qa("[data-p5-personal]")).toHaveLength(0);
  });

  it("the ▾ menu holds the week, Add event and Keep time for you", () => {
    client.setQueryData(qk.personalPresets(), { visible: true });
    mount(PhoneCalendar);
    expect(qa("[data-v2p-calmenu]")).toHaveLength(0);
    click(q("[data-v2p-month-menu]"));
    const menu = q("[data-v2p-calmenu]");
    expect(menu.textContent).toContain("Week 36 · 31 Aug – 6 Sep");
    expect(menu.textContent).toContain("Add event");
    expect(menu.textContent).toContain("Keep time for you");
    // Today is only offered away from today
    expect(qa("[data-v2p-menu-today]")).toHaveLength(0);
    click(q("[data-p5-personal]"));
    expect(qa("[data-v2p-calmenu]")).toHaveLength(0); // a pick closes it
    expect(host.textContent).toContain("Kept for you");
  });

  it("the ▾ menu closes on Escape and on a tap outside it", () => {
    mount(PhoneCalendar);
    click(q("[data-v2p-month-menu]"));
    expect(qa("[data-v2p-calmenu]")).toHaveLength(1);
    // the first item has focus, and Escape is heard on the document
    expect(document.activeElement?.getAttribute("role")).toMatch(/^menuitem/);
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
    });
    expect(qa("[data-v2p-calmenu]")).toHaveLength(0);
    click(q("[data-v2p-month-menu]"));
    act(() => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(qa("[data-v2p-calmenu]")).toHaveLength(0);
  });

  it("a task in the list has a round check that completes it in one tap, an event has none", async () => {
    toggle.mockClear();
    mount(PhoneCalendar);
    expect(qa("[data-v2p-check=t1]")).toHaveLength(1);
    const undo = jest.fn();
    toggle.mockResolvedValueOnce({ result: null, undo });
    click(q("[data-v2p-check=t1]"));
    await flush();
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(qa("[data-v2p-check=e1]")).toHaveLength(0);
    // "Done", and the card's Undo is the write's own inverse
    expect(snackMock).toHaveBeenCalledWith("Done", undo);
    (snackMock.mock.calls.at(-1)?.[1] as () => void)();
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("today's habits are one strip at the top of the day: a tap marks it, with Undo", async () => {
    snackMock.mockClear();
    mount(PhoneCalendar);
    const strip = q("[data-v2p-habits]");
    expect(strip.querySelectorAll("[data-ha-habit]")).toHaveLength(1);
    expect(
      strip.compareDocumentPosition(q(".v2p-timeline")) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    fetchMock.mockImplementation((url: unknown) =>
      String(url).includes("/completions/")
        ? Promise.resolve({
            ok: true,
            status: 204,
            statusText: "",
            text: () => Promise.resolve(""),
          })
        : new Promise<never>(() => {})
    );
    click(q('[data-v2p-habits] [data-ha-habit="h1"]'));
    await flush();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/habits/h1/completions/today",
      expect.objectContaining({ method: "PUT" })
    );
    expect(snackMock).toHaveBeenCalledWith("Habit done", expect.any(Function));
    // not on another day
    click(q("[data-v2p-day='2026-09-03']"));
    expect(qa("[data-v2p-habits]")).toHaveLength(0);
  });

  it("Earlier today is one folded row above the plate, not in the footer", () => {
    mount(PhoneCalendar);
    const earlier = q(".v2p-fold.is-earlier");
    const plate = q("[data-v2p-plate]");
    expect(
      earlier.compareDocumentPosition(plate) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(earlier.textContent).toContain("Earlier today");
    expect(earlier.textContent).toContain("1");
    expect(qa("[data-v2p-earlier]")).toHaveLength(0); // folded
    click(q(".v2p-fold.is-earlier .pk-sec-fold"));
    expect(qa("[data-v2p-earlier] [data-v2p-tl=t2]")).toHaveLength(1);
  });

  describe("free windows", () => {
    const D3 = "2026-09-03";
    const two = () =>
      client.setQueryData(qk.tasks({}), [
        task("a", {
          dueDate: D3,
          scheduledStart: `${D3}T10:00`,
          estimatedMinutes: 30,
        }),
        task("b", {
          dueDate: D3,
          scheduledStart: `${D3}T13:00`,
          estimatedMinutes: 30,
        }),
      ]);
    it("a gap between two blocks says how long, and a tap on it opens the new-event sheet on it for 30 min", () => {
      two();
      mount(PhoneCalendar);
      click(q("[data-v2p-day='2026-09-03']"));
      const row = q("[data-v2p-free=b]");
      expect(row.textContent).toContain("2 h 30 min free");
      // the window sits between the two blocks
      expect(
        q("[data-v2p-plate=a]").compareDocumentPosition(row) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      click(row);
      expect(usePhoneOverlays.getState().newEvent).toEqual({
        startAt: `${D3}T10:30`,
        endAt: `${D3}T11:00`,
      });
    });
    it("the window that ends at the plate is drawn above the plate", () => {
      // 10:00: the 09:00 block is over, the plate is Planning at 14:00, and
      // the gap between now and it is the window that ends at the plate
      jest.setSystemTime(new Date("2026-09-02T10:00:00Z"));
      mount(PhoneCalendar);
      const plate = q("[data-v2p-plate]");
      const id = plate.getAttribute("data-v2p-plate");
      const row = q(`[data-v2p-free=${id}]`);
      expect(
        row.compareDocumentPosition(plate) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    });
    it("no window before the first block or after the last", () => {
      two();
      mount(PhoneCalendar);
      click(q("[data-v2p-day='2026-09-03']"));
      expect(qa("[data-v2p-free]")).toHaveLength(1);
    });
  });

  describe("Auto-fit", () => {
    it("the pill is not shown until the plan is known", () => {
      mount(PhoneCalendar);
      expect(qa("[data-v2p-autofit-go]")).toHaveLength(0);
    });
    it("a Free person gets the paywall, not a dead button", () => {
      client.setQueryData(qk.plan(), { kind: "free" });
      mount(PhoneCalendar);
      const pill = q<HTMLButtonElement>("[data-v2p-autofit-go]");
      expect(pill.textContent).toBe("Auto-fit");
      expect(pill.disabled).toBe(false);
      click(pill);
      expect(usePaywallStore.getState().open).toBe(true);
      expect(usePaywallStore.getState().feature).toBe("Plan my day");
      expect(
        fetchMock.mock.calls.some((c) => c[0] === "/api/ai/plan-day")
      ).toBe(false);
    });
    it("only on today: a day that is not today has no pill", () => {
      client.setQueryData(qk.plan(), { kind: "monthly" });
      mount(PhoneCalendar);
      click(q("[data-v2p-day='2026-09-03']"));
      expect(qa("[data-v2p-autofit]")).toHaveLength(0);
    });
    it("a Pro person runs Plan my day with it", async () => {
      client.setQueryData(qk.plan(), { kind: "monthly" });
      mount(PhoneCalendar);
      await click(q("[data-v2p-autofit-go]"));
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/ai/plan-day",
        expect.objectContaining({ method: "POST" })
      );
    });
    it("is not there when everything has a time", () => {
      client.setQueryData(qk.tasks({}), [calTasks[0], calTasks[1]]);
      mount(PhoneCalendar);
      expect(qa("[data-v2p-autofit]")).toHaveLength(0);
    });
  });

  it("a task opens the task sheet, an event opens the event sheet", () => {
    mount(PhoneCalendar);
    click(q("[data-v2p-tl=t1]"));
    expect(usePhoneOverlays.getState().taskId).toBe("t1");
    click(q("[data-v2p-plate]"));
    expect(usePhoneOverlays.getState().event).toMatchObject({
      title: "Planning",
      meta: "Wednesday 2 Sep",
      facts: [
        ["Time", "14:00–15:00"],
        ["Length", "1 h"],
        ["Calendar", "Work"],
        ["Overlaps", "Write brief"],
      ],
    });
  });

  it("‹ › page a week; Today comes back", () => {
    mount(PhoneCalendar);
    click(q("[data-p5-step='1']"));
    expect(selected()).toBe("2026-09-09");
    click(q("[data-p5-step='-1']"));
    click(q("[data-p5-step='-1']"));
    expect(selected()).toBe("2026-08-26");
    click(q("[data-v2p-month-menu]"));
    click(q("[data-v2p-menu-today]"));
    expect(selected()).toBe(TODAY);
  });

  describe("sideways swipe", () => {
    const body = () => q<HTMLElement>(".v2p-swap");
    it("moves a day on a clear swipe, from the last move", () => {
      mount(PhoneCalendar);
      fire(body(), "pointerdown", { x: 300, y: 100 });
      fire(window, "pointermove", { x: 180, y: 104 });
      fire(window, "pointerup", { x: 0, y: 0 }); // the up event's own coordinates are not used
      expect(selected()).toBe("2026-09-03");
    });
    it("a cancel never pages", () => {
      mount(PhoneCalendar);
      fire(body(), "pointerdown", { x: 300, y: 100 });
      fire(window, "pointermove", { x: 100, y: 100 });
      fire(window, "pointercancel");
      fire(window, "pointerup", { x: 100, y: 100 });
      expect(selected()).toBe(TODAY);
    });
    it("a second finger is ignored, and another finger's up does not end it", () => {
      mount(PhoneCalendar);
      fire(body(), "pointerdown", { x: 300, y: 100, id: 1 });
      fire(body(), "pointerdown", { x: 300, y: 100, id: 2 });
      fire(window, "pointermove", { x: 120, y: 100, id: 2 });
      fire(window, "pointerup", { x: 120, y: 100, id: 2 });
      expect(selected()).toBe(TODAY); // finger 2 paged nothing and ended nothing
      fire(window, "pointermove", { x: 150, y: 100, id: 1 });
      fire(window, "pointerup", { x: 150, y: 100, id: 1 });
      expect(selected()).toBe("2026-09-03");
    });
    it("a vertical drag is a scroll, not a swipe", () => {
      mount(PhoneCalendar);
      fire(body(), "pointerdown", { x: 200, y: 100 });
      fire(window, "pointermove", { x: 170, y: 300 });
      fire(window, "pointerup", { x: 170, y: 300 });
      expect(selected()).toBe(TODAY);
    });
    it("the tap that ends a swipe does not open the row under it", () => {
      client.setQueryData(qk.tasks({}), [
        ...calTasks,
        task("next", {
          dueDate: "2026-09-03",
          scheduledStart: "2026-09-03T10:00",
          estimatedMinutes: 30,
        }),
      ]);
      mount(PhoneCalendar);
      fire(q("[data-v2p-tl=t1]"), "pointerdown", { x: 300, y: 100 });
      fire(window, "pointermove", { x: 150, y: 100 });
      fire(window, "pointerup", { x: 150, y: 100 });
      expect(selected()).toBe("2026-09-03");
      // the browser sends a click to what is under the finger now
      click(q("[data-v2p-plate=next]"));
      expect(usePhoneOverlays.getState().taskId).toBeNull();
    });
    it("unmounting in the middle of a swipe lets go of the window", () => {
      mount(PhoneCalendar);
      const add = jest.spyOn(window, "addEventListener");
      const remove = jest.spyOn(window, "removeEventListener");
      fire(body(), "pointerdown", { x: 300, y: 100 });
      const added = add.mock.calls.filter((c) => /^pointer/.test(String(c[0])));
      expect(added.length).toBe(3);
      act(() => root.unmount());
      // Only the swipe's own listeners: the idle detector the fog joins
      // (sky-rest) adds and drops its own window listeners at mount/unmount.
      const removed = remove.mock.calls.filter(
        (c) =>
          /^pointer/.test(String(c[0])) &&
          added.some((a) => a[0] === c[0] && a[1] === c[1])
      );
      expect(removed.length).toBe(3);
      root = createRoot(host);
    });
  });

  it("Month: the grid of the month, a day picked keeps the month; steps and swipe page months", () => {
    mount(PhoneCalendar);
    click(q("[data-v2p-view-btn=month]"));
    expect(qa("[data-v2p-mc]")).toHaveLength(35);
    click(q("[data-v2p-mc='2026-09-10']"));
    expect(qa("[data-v2p-mc]")).toHaveLength(35);
    expect(q("[data-v2p-month-day]").getAttribute("data-v2p-month-day")).toBe(
      "2026-09-10"
    );
    click(q("[data-p5-step='1']"));
    expect(q(".pk-title").textContent).toBe("October");
    expect(q("[data-v2p-month-day]").getAttribute("data-v2p-month-day")).toBe(
      "2026-10-10"
    );
  });

  it("Add event (in the ▾ menu) opens the new-event sheet on a free half hour of the day", () => {
    mount(PhoneCalendar);
    click(q("[data-v2p-month-menu]"));
    click(q("[data-p5-new-event]"));
    // 14:20 now: 14:30 touches the event on now and Write brief, so the next free hour
    expect(usePhoneOverlays.getState().newEvent).toEqual({
      startAt: `${TODAY}T15:30`,
      endAt: `${TODAY}T16:30`,
    });
  });

  it("a day with nothing says so", () => {
    // the week has an event (today's), the picked day has nothing
    client.setQueryData(qk.tasks({}), []);
    mount(PhoneCalendar);
    click(q("[data-v2p-day='2026-09-04']"));
    expect(host.textContent).toContain("Nothing planned");
    expect(host.textContent).toContain("A free day.");
    expect(qa("[data-v2p-cal-empty]")).toHaveLength(0);
  });

  const noEvents = (feeds: { type: string }[]) => {
    client.setQueryData(
      qk.events({ from: "2026-08-31", to: "2026-10-12" }),
      []
    );
    client.setQueryData(
      [...qk.events(), "calendars"],
      feeds.map((f, i) => ({ id: `f${i}`, name: "Cal", enabled: true, ...f }))
    );
  };

  it("an unconnected week with no event offers to connect or add one", () => {
    noEvents([{ type: "LOCAL" }]);
    mount(PhoneCalendar);
    const card = q("[data-v2p-cal-empty='connect']");
    expect(card.textContent).toContain("No calendar here yet.");
    expect(q("[data-v2p-cal-connect]").getAttribute("href")).toBe(
      "/connections"
    );
    click(q("[data-v2p-cal-add]"));
    expect(usePhoneOverlays.getState().newEvent).not.toBeNull();
  });

  it("a connected week with nothing in it says so, quietly", () => {
    client.setQueryData(qk.tasks({}), []);
    noEvents([{ type: "GOOGLE" }]);
    mount(PhoneCalendar);
    expect(qa("[data-v2p-cal-empty]")).toHaveLength(0);
    expect(host.textContent).toContain("Nothing this week");
    expect(host.textContent).not.toContain("A free day.");
  });

  it("the Starter game's card sits where the free day's line is", () => {
    client.setQueryData(qk.tasks({}), []);
    client.setQueryData(
      qk.events({ from: "2026-08-31", to: "2026-10-12" }),
      []
    );
    starter(true);
    mount(PhoneCalendar);
    expect(q("[data-sg-entry]").getAttribute("data-sg-entry")).toBe("calendar");
    expect(host.textContent).toContain("Fill your week");
    expect(host.textContent).not.toContain("A free day.");
  });
});

describe("two faces, one state (crossing 700 px)", () => {
  it("Home keeps Skip and the open sections across a swap and back", () => {
    mount(PhoneHome);
    click(q("[data-ha-skip]"));
    expect(q("[data-ha-card]").getAttribute("data-ha-card")).toBe("am");
    swap(PhoneHome, "desktop");
    expect(qa(".pk-screen")).toHaveLength(0);
    expect(qa("[data-desktop]")).toHaveLength(1);
    swap(PhoneHome, "phone");
    expect(q("[data-ha-card]").getAttribute("data-ha-card")).toBe("am");
    expect(qa("[data-ha-habit]")).toHaveLength(1);
  });

  it("a row that is mid-exit still writes, once, when the window is resized", async () => {
    jest.useFakeTimers({ now: NOW });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string) => ({
        matches: false, // motion on: the exit plays in steps
        media: query,
        addEventListener() {},
        removeEventListener() {},
      }),
    });
    mount(PhoneHome);
    click(q('[data-pk-row="pm"] .pk-check'));
    expect(toggle).not.toHaveBeenCalled(); // the check is still showing
    swap(PhoneHome, "desktop");
    await act(async () => {
      jest.advanceTimersByTime(700);
    });
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(toggle.mock.calls[0]).toEqual([
      expect.objectContaining({ id: "pm" }),
    ]);
    swap(PhoneHome, "phone");
    await act(async () => {
      jest.advanceTimersByTime(700);
    });
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it("the desktop's state survives a round trip through the phone (and the phone's the desktop)", () => {
    mount(PhoneHome, "desktop");
    click(q("[data-d=tab]"));
    click(q("[data-d=late]"));
    click(q("[data-d=skip]"));
    click(q("[data-d=done]")); // the fold both faces share: Done today opens
    swap(PhoneHome, "phone");
    expect(qa("[data-desktop]")).toHaveLength(0);
    // Done today is open on the phone too, and Skip passed nothing real over
    expect(qa("[data-pk-row=doneNow]")).toHaveLength(1);
    click(q("[data-ha-skip]"));
    swap(PhoneHome, "desktop");
    expect(q("[data-d=tab]").textContent).toBe("week");
    expect(q("[data-d=late]").textContent).toBe("true");
    expect(q("[data-d=skip]").textContent).toBe("x,late"); // the phone's Skip is in the same list
    expect(q("[data-d=done]").textContent).toBe("false");
  });

  it("a desktop row's strike ends after the face is gone", () => {
    jest.useFakeTimers({ now: NOW });
    // Completed tasks: hide, so the struck row folds and goes
    client.setQueryData(qk.settings(), {
      theme: "light",
      defaultView: "week",
      timeZone: "UTC",
      weekStartDay: "monday",
      timeFormat: "24h",
      prefs: { taskView: { completed: "hide" } },
    });
    mount(PhoneHome, "desktop");
    click(q("[data-d=leaving]"));
    expect(q("[data-d=leaving]").textContent).toBe("a");
    swap(PhoneHome, "phone"); // the desktop face unmounts mid-strike
    act(() => {
      jest.advanceTimersByTime(1500);
    });
    swap(PhoneHome, "desktop");
    expect(q("[data-d=leaving]").textContent).toBe("");
  });

  describe("Calendar", () => {
    beforeEach(() =>
      client.setQueryData(qk.tasks({}), [
        task("loose", { title: "Reply to Sam" }),
        task("t1", { scheduledStart: `${TODAY}T14:30`, estimatedMinutes: 60 }),
      ])
    );
    it("keeps the picked day and the view", () => {
      mount(PhoneCalendar);
      click(q("[data-v2p-day='2026-09-04']"));
      click(q("[data-v2p-view-btn=month]"));
      click(q("[data-v2p-mc='2026-09-10']"));
      swap(PhoneCalendar, "desktop");
      expect(qa(".pk-screen")).toHaveLength(0);
      swap(PhoneCalendar, "phone");
      expect(q("[data-v2p-month-day]").getAttribute("data-v2p-month-day")).toBe(
        "2026-09-10"
      );
      expect(q("[data-v2p-view]").getAttribute("data-v2p-view")).toBe("month");
    });
    it("keeps the desktop's paging, view and slot draft across a round trip", () => {
      mount(PhoneCalendar, "desktop");
      click(q("[data-d=week]"));
      click(q("[data-d=view]"));
      click(q("[data-d=draft]"));
      swap(PhoneCalendar, "phone");
      expect(qa("[data-desktop]")).toHaveLength(0);
      click(q("[data-v2p-day='2026-09-04']")); // the phone's own pick, meanwhile
      swap(PhoneCalendar, "desktop");
      expect(q("[data-d=week]").textContent).toBe("2026-09-14");
      expect(q("[data-d=view]").textContent).toBe("days");
      expect(q("[data-d=draft]").textContent).toBe(TODAY);
      swap(PhoneCalendar, "phone");
      expect(
        q("[role=tab][aria-selected=true]").getAttribute("data-v2p-day")
      ).toBe("2026-09-04");
    });
    it("keeps an open fold", () => {
      mount(PhoneCalendar);
      expect(qa("[data-v2p-tl=loose]")).toHaveLength(0);
      click(q(".v2p-fold .pk-sec-fold"));
      expect(qa("[data-v2p-tl=loose]")).toHaveLength(1);
      swap(PhoneCalendar, "desktop");
      swap(PhoneCalendar, "phone");
      expect(qa("[data-v2p-tl=loose]")).toHaveLength(1);
    });
  });
});

it.each([
  ["phone", PhoneHomeV2],
  ["desktop", DesktopV2On],
] as const)(
  "asks where Needt was found above Done today (%s)",
  async (ui, screen) => {
    seedHomeEvents(EVENTS);
    client.setQueryData(["found-us"], true);
    client.setQueryData(qk.firstReplan(), null);
    await mount(screen, ui);
    await flush();
    const row = q<HTMLElement>("[data-hd-found-us]");
    const list = row.closest(ui === "phone" ? ".v2p-day" : ".hd-list")!;
    expect(list).not.toBeNull();
    expect(row.compareDocumentPosition(q("[data-hv2-list]"))).toBe(
      Node.DOCUMENT_POSITION_PRECEDING
    );
    const done = Array.from(list.children).find((el) =>
      el.textContent?.startsWith("Done today")
    )!;
    expect(row.compareDocumentPosition(done)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  }
);
