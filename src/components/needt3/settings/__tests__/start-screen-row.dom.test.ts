/**
 * @jest-environment jsdom
 */
import { act, createElement as h } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import { GeneralSection } from "../PrefSections";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../ctx/PortalScope", () => ({
  useV3PortalContainer: () => document.body,
}));
jest.mock("@/lib/notifications", () => ({
  notify: { error: jest.fn(), success: jest.fn() },
}));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

let host: HTMLDivElement;
let root: Root;
let patches: unknown[];

const settingsRow = (prefs: Record<string, unknown>) => ({
  userId: "u1",
  theme: "system",
  timeZone: "Europe/Zurich",
  prefs,
});

function mockFetch(prefs: Record<string, unknown>) {
  patches = [];
  (globalThis as { fetch?: unknown }).fetch = jest.fn(
    async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        patches.push(body);
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(settingsRow(body.prefs ?? {})),
        };
      }
      const body = String(url).includes("/api/user-settings")
        ? settingsRow(prefs)
        : {};
      return { ok: true, status: 200, text: async () => JSON.stringify(body) };
    }
  );
}

async function render() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () => {
    root.render(h(QueryClientProvider, { client }, h(GeneralSection)));
  });
  for (let i = 0; i < 5; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
});

const trigger = () =>
  host.querySelector('button[aria-label="Open Needt on"]') as HTMLElement;
const options = () => [...document.querySelectorAll('[role="menuitemradio"]')];
const open = () =>
  act(async () => {
    trigger().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
    );
  });

describe("Settings > General > Open Needt on", () => {
  it("is one select that reads Last screen when nothing is saved", async () => {
    mockFetch({});
    await render();
    expect(trigger()).not.toBeNull();
    expect(trigger().textContent).toContain("Last screen");
  });

  it("shows the saved choice", async () => {
    mockFetch({ startScreen: "tasks" });
    await render();
    expect(trigger().textContent).toContain("Tasks");
  });

  it("offers Last screen, Home, Tasks and Calendar and saves the pick as a pref", async () => {
    mockFetch({});
    await render();
    await open();
    expect(options().map((o) => o.textContent)).toEqual([
      "Last screen",
      "Home",
      "Tasks",
      "Calendar",
    ]);
    await act(async () => {
      (options()[3] as HTMLElement).click();
    });
    expect(patches).toContainEqual({ prefs: { startScreen: "calendar" } });
  });
});
