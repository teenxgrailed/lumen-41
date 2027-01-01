/**
 * @jest-environment jsdom
 *
 * Changes saved on the device are cleared only when the server says nobody is
 * signed in. A session check that reached nobody is no answer, also while the
 * browser calls itself online.
 */
import { act, createElement as h } from "react";

import { createRoot } from "react-dom/client";

import { PWARegister } from "../PWARegister";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("lucide-react", () => ({ WifiOff: () => null }));
jest.mock("@/components/providers/app-session-context", () => ({
  useAppSession: () => ({ data: null, status: "unauthenticated" }),
}));
jest.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({ activeWorkspace: null }),
}));

const sent: string[] = [];

async function open(session: () => Promise<Response>) {
  sent.length = 0;
  window.matchMedia = jest.fn(() => ({ matches: false })) as never;
  global.fetch = jest.fn(session) as never;
  const worker = {
    postMessage: (message: { type: string }) => sent.push(message.type),
  };
  const registration = { active: worker, update: async () => undefined };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      controller: worker,
      register: async () => registration,
      getRegistration: async () => registration,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
  });
  (globalThis as { MessageChannel?: unknown }).MessageChannel ??= class {
    port1 = { close() {}, onmessage: null };
    port2 = {};
  };
  const root = createRoot(document.createElement("div"));
  await act(async () => {
    root.render(h(PWARegister));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  act(() => root.unmount());
}

it("keeps them when the session check reaches nobody", async () => {
  expect(navigator.onLine).toBe(true);
  await open(() => Promise.reject(new TypeError("Failed to fetch")));
  expect(sent).not.toContain("NEEDT_CLEAR_OFFLINE_DATA");
});

it("keeps them when a proxy answers instead of the server", async () => {
  await open(
    async () => ({ ok: false, status: 502, json: async () => ({}) }) as Response
  );
  expect(sent).not.toContain("NEEDT_CLEAR_OFFLINE_DATA");
});

it("clears them once the server says nobody is signed in", async () => {
  await open(
    async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response
  );
  expect(sent).toContain("NEEDT_CLEAR_OFFLINE_DATA");
});
