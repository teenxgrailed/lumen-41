/**
 * @jest-environment jsdom
 *
 * The offline line says "kept" only of what outlives the page. A write the
 * open tab holds until the network returns is lost on a reload, so the line
 * asks to keep Needt open instead.
 */
import { act, createElement as h } from "react";

import {
  MutationObserver,
  QueryClient,
  QueryClientProvider,
  onlineManager,
} from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import { OfflineIndicator } from "../OfflineIndicator";
import { PhoneOfflineIndicator } from "../PhoneOfflineIndicator";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let queued: number | null = null;
jest.mock("../../states/useOfflineQueue", () => ({
  useOfflineQueue: () => ({ online: false, queued }),
}));

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  queued = null;
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: false,
  });
  onlineManager.setOnline(false);
  client = new QueryClient();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  client.clear();
  onlineManager.setOnline(true);
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: true,
  });
});

const render = (line: typeof OfflineIndicator) =>
  act(() => root.render(h(QueryClientProvider, { client }, h(line))));
const write = () =>
  act(async () => {
    void new MutationObserver(client, {
      mutationFn: async () => undefined,
    }).mutate();
  });
const details = () => {
  act(() => host.querySelector("button")?.click());
  return host.querySelector("[data-st-offline-pop]")?.textContent;
};

it("phone: promises nothing, and asks to stay open once a write is held", async () => {
  render(PhoneOfflineIndicator);
  expect(host.textContent).toBe("offline");
  await write();
  expect(host.textContent).toBe("offline · keep Needt open");
});

it("phone: needs no query client", () => {
  act(() => root.render(h(PhoneOfflineIndicator)));
  expect(host.textContent).toBe("offline");
});

it("computer: counts a held write and says it can be lost", async () => {
  render(OfflineIndicator);
  expect(host.textContent).toBe("offline");
  await write();
  expect(host.textContent).toBe("offline · 1 change waiting");
  expect(details()).toMatch(/Keep this tab open .* lost/);
});

it("computer: says kept of the worker's queue alone", () => {
  queued = 2;
  render(OfflineIndicator);
  expect(host.textContent).toBe("offline · 2 changes waiting");
  expect(details()).toMatch(/Kept on this device/);
});
