/**
 * @jest-environment jsdom
 *
 * A meeting moved in Google, or added by a connected AI, appears on a calendar
 * that is already open: the "calendar-updated" event refreshes what the v3
 * calendar reads.
 */
import { act, createElement as h } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";

import { qk } from "@/lib/needt3/query-keys";

import { useRealtimeSync } from "../useRealtimeSync";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/components/providers/app-session-context", () => ({
  useAppSession: () => ({ status: "authenticated" }),
}));
jest.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({ activeWorkspace: { workspace: { id: "w1" } } }),
}));
jest.mock("@/store/calendar", () => ({
  useCalendarStore: {
    getState: () => ({ refreshEvents: jest.fn(), refreshFeeds: jest.fn() }),
  },
}));
jest.mock("@/store/task", () => ({
  useTaskStore: { getState: () => ({ fetchTasks: jest.fn() }) },
}));
jest.mock("@/lib/notifications", () => ({
  notify: { success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

global.fetch = jest.fn(async () => ({
  ok: true,
  status: 200,
  text: async () => "{}",
  json: async () => ({}),
})) as unknown as typeof fetch;

it("a calendar-updated event makes the open calendar read again", () => {
  const listeners = new Map<string, () => void>();
  (globalThis as { EventSource?: unknown }).EventSource = class {
    addEventListener(name: string, listener: () => void) {
      listeners.set(name, listener);
    }
    close() {}
  };
  const client = new QueryClient();
  const week = qk.events({ start: "2027-01-04", end: "2027-01-11" } as never);
  const calendars = [...qk.events(), "calendars"];
  for (const key of [qk.events(), week, calendars, qk.tasks()])
    client.setQueryData(key, []);
  const Probe = () => {
    useRealtimeSync();
    return null;
  };
  const root = createRoot(document.createElement("div"));
  act(() => root.render(h(QueryClientProvider, { client }, h(Probe))));

  act(() => listeners.get("calendar-updated")!());

  const stale = (key: readonly unknown[]) =>
    client.getQueryState(key)?.isInvalidated;
  expect(stale(qk.events())).toBe(true);
  expect(stale(week)).toBe(true);
  expect(stale(calendars)).toBe(true);
  expect(stale(qk.tasks())).toBe(false);
  act(() => root.unmount());
});
