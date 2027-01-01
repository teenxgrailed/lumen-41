/**
 * @jest-environment jsdom
 *
 * Coming back to the tab offline makes the session check fail. The count of
 * waiting changes stays; once online without a session it goes.
 */
import { act, createElement as h } from "react";

import { createRoot } from "react-dom/client";

import { useOfflineQueue } from "../useOfflineQueue";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let mockUser: string | null = "u1";
jest.mock("../../root/V3Root", () => ({ useDesignV3: () => true }));
jest.mock("@/components/providers/app-session-context", () => ({
  useAppSession: () => ({ data: mockUser ? { user: { id: mockUser } } : null }),
}));
jest.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({ activeWorkspace: { workspace: { id: "w1" } } }),
}));
jest.mock("@/lib/pwa/offline-client", () => ({
  OFFLINE_SCHEMA_VERSION: 2,
  setNeedtOfflineScope: async () => undefined,
}));

const connection = (online: boolean) => {
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: online,
  });
  window.dispatchEvent(new Event(online ? "online" : "offline"));
};

it("keeps the count while the session cannot be checked", async () => {
  let fromWorker: (data: object) => void = () => undefined;
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      controller: { postMessage: jest.fn() },
      addEventListener: (_: string, fn: (event: object) => void) => {
        fromWorker = (data) => fn({ data });
      },
      removeEventListener: jest.fn(),
    },
  });
  let seen: number | null = null;
  const Probe = () => {
    seen = useOfflineQueue().queued;
    return null;
  };
  const root = createRoot(document.createElement("div"));
  const render = () => act(async () => root.render(h(Probe)));
  await render();
  await act(async () => connection(false));
  act(() =>
    fromWorker({ type: "NEEDT_OFFLINE_STATE", scopeKey: "2:u1:w1", count: 2 })
  );
  expect(seen).toBe(2);

  mockUser = null;
  await render();
  expect(seen).toBe(2);

  await act(async () => connection(true));
  await render();
  expect(seen).toBeNull();
  act(() => root.unmount());
});
