/** @jest-environment jsdom */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { LastScreenTracker } from "../LastScreenTracker";

let pathname = "/tasks";
jest.mock("next/navigation", () => ({ usePathname: () => pathname }));
jest.mock("@/lib/needt3/hooks/settings", () => ({
  useSettings: () => ({ data: { userId: "u1" } }),
}));

const G = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
G.IS_REACT_ACT_ENVIRONMENT = true;

const fetchMock = jest.fn();
let host: HTMLDivElement;
let root: Root;

const stored = () =>
  JSON.parse(window.localStorage.getItem("needt:last-screen:u1") ?? "null");
const sent = () =>
  fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)));

const mount = () =>
  act(() => {
    root.render(h(LastScreenTracker));
  });

const go = (path: string, search = "") => {
  pathname = path;
  window.history.replaceState(null, "", `${path}${search}`);
  return mount();
};

beforeEach(() => {
  jest.useFakeTimers();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true });
  Object.assign(globalThis, { fetch: fetchMock });
  window.localStorage.clear();
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  jest.useRealTimers();
});

describe("LastScreenTracker", () => {
  it("keeps the screen locally at once and sends it to the server after a pause", async () => {
    await go("/tasks", "?view=week");
    expect(stored()).toMatchObject({
      path: "/tasks?view=week",
      synced: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(sent()).toEqual([
      { prefs: { lastScreen: { path: "/tasks?view=week" } } },
    ]);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/user-settings");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "PATCH",
      keepalive: true,
    });
    expect(stored().synced).toBe(true);
  });

  it("sends only the screen the person stayed on", async () => {
    await go("/tasks");
    await go("/pages/abc");
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(sent()).toEqual([{ prefs: { lastScreen: { path: "/pages/abc" } } }]);
  });

  it("never remembers settings, auth or other one-off screens", async () => {
    await go("/settings");
    await go("/auth/signin");
    await go("/upgrade");
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(stored()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the screen when the tab is hidden, without waiting", async () => {
    await go("/mail");
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(sent()).toEqual([{ prefs: { lastScreen: { path: "/mail" } } }]);
  });

  it("sends a write the last visit never got to send, on the next open", async () => {
    window.localStorage.setItem(
      "needt:last-screen:u1",
      JSON.stringify({ path: "/projects/p1", at: 1_000, synced: false })
    );
    await go("/settings");
    await act(async () => {
      jest.advanceTimersByTime(10);
    });
    expect(sent()).toEqual([
      { prefs: { lastScreen: { path: "/projects/p1" } } },
    ]);
  });

  it("keeps the local copy unsynced when the server write fails", async () => {
    fetchMock.mockResolvedValue({ ok: false });
    await go("/goals");
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(stored()).toMatchObject({ path: "/goals", synced: false });
  });
});
