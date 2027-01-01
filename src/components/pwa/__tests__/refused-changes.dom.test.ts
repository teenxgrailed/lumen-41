/**
 * @jest-environment jsdom
 *
 * A change made offline that the server will not take: the person is told
 * once, then the worker lets go of it. What is only waiting is sent again
 * while the page is open.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { PWARegister } from "../PWARegister";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mockWarning = jest.fn();
jest.mock("lucide-react", () => ({ WifiOff: () => null }));
jest.mock("@/lib/notifications", () => ({
  notify: { warning: (...a: unknown[]) => mockWarning(...a) },
}));
jest.mock("@/components/providers/app-session-context", () => ({
  useAppSession: () => ({ data: null, status: "loading" }),
}));
jest.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({ activeWorkspace: null }),
}));

let root: Root;
let host: HTMLDivElement;
let sent: string[];
let fromWorker: (data: object) => void;
const shown = (state: "visible" | "hidden") =>
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: state,
  });

beforeEach(async () => {
  jest.useFakeTimers();
  mockWarning.mockClear();
  shown("visible");
  sent = [];
  window.matchMedia = jest.fn(() => ({ matches: false })) as never;
  const worker = {
    postMessage: (message: { type: string }) => sent.push(message.type),
  };
  const registration = { update: async () => undefined };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      controller: worker,
      register: async () => registration,
      addEventListener: (type: string, fn: (event: object) => void) => {
        if (type === "message") fromWorker = (data) => fn({ data });
      },
      removeEventListener: jest.fn(),
    },
  });
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root.render(h(PWARegister)));
  sent.length = 0;
});
afterEach(() => {
  act(() => root.unmount());
  jest.useRealTimers();
});

const state = (data: object) =>
  act(() => fromWorker({ type: "NEEDT_OFFLINE_STATE", count: 1, ...data }));

const inApp = (run: () => void) => {
  const app = document.createElement("div");
  app.className = "needt-v3";
  document.body.appendChild(app);
  run();
  app.remove();
};

it("names the task, says it once and lets go", () => {
  // The sign-in page shows no notices: nothing is said or dropped there.
  state({ state: "conflict", refused: ["Call Anna"] });
  expect(mockWarning).not.toHaveBeenCalled();
  inApp(() => state({ state: "conflict", refused: ["Call Anna"] }));
  expect(mockWarning.mock.calls[0][0]).toBe(
    "Your offline change to “Call Anna” was not saved"
  );
  expect(sent).toEqual(["NEEDT_DROP_REFUSED"]);
});

it("waits with it while nobody looks at the tab", () => {
  shown("hidden");
  inApp(() => state({ state: "conflict", refused: ["a", "b"] }));
  expect(mockWarning).not.toHaveBeenCalled();
  shown("visible");
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  expect(sent).toEqual(["NEEDT_OFFLINE_STATE_REQUEST"]);
});

it("sends what waits again, and nothing when the queue is empty", () => {
  state({ state: "retry", refused: [] });
  act(() => void jest.advanceTimersByTime(31_000));
  expect(sent).toEqual(["NEEDT_SYNC_NOW"]);
  state({ state: "idle", count: 0, refused: [] });
  act(() => void jest.advanceTimersByTime(61_000));
  expect(sent).toEqual(["NEEDT_SYNC_NOW"]);
  expect(mockWarning).not.toHaveBeenCalled();
});

it("leaves the offline line to the app's own screens", () => {
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: false,
  });
  act(() => void window.dispatchEvent(new Event("offline")));
  state({ state: "pending", refused: [] });
  expect(host.textContent).toBe("1 change saved locally.");
  const app = document.createElement("div");
  app.className = "needt-v3";
  document.body.appendChild(app);
  state({ state: "pending", count: 2, refused: [] });
  expect(host.textContent).toBe("");
  app.remove();
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: true,
  });
});
