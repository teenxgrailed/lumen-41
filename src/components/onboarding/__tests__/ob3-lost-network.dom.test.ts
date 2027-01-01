/**
 * @jest-environment jsdom
 *
 * The network goes away for a few seconds: the flow asks again by itself and
 * never reads "no answer" as "sign-up is closed".
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { Ob3Flow } from "../Ob3Flow";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/styles/onboarding/ob3-desk.css", () => ({}));
jest.mock("@/styles/onboarding/ob3.css", () => ({}));
jest.mock("@/styles/onboarding-entry.css", () => ({}));
jest.mock("@/lib/needt3/fonts", () => ({ V3_FONT_CLASSES: "" }));
jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("../WarmApp", () => ({ WarmApp: () => null }));
jest.mock("../Ob3Sky", () => ({ Ob3Sky: () => null }));
jest.mock("@/components/needt3/phone/auth/BarStyleStep", () => ({
  BarStyleStep: () => null,
}));

let host: HTMLDivElement;
let root: Root;
let online = false;
const asked: string[] = [];

const answer = (body: unknown) => ({
  ok: true,
  status: 200,
  json: async () => body,
});

beforeEach(() => {
  jest.useFakeTimers();
  window.sessionStorage.clear();
  online = false;
  asked.length = 0;
  global.fetch = jest.fn(async (url: string) => {
    asked.push(url);
    if (!online) throw new TypeError("Failed to fetch");
    if (url.includes("public-signup")) return answer({ enabled: true });
    if (url.includes("providers")) return answer({ google: {} });
    return answer({ plan: null });
  }) as unknown as typeof fetch;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
});

const open = (startStep: string) =>
  act(async () => {
    root.render(h(Ob3Flow, { session: null, startStep }));
  });
const wait = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

it("sign-up stays open while there is no answer, and Google appears later", async () => {
  await open("account");
  await wait(5000);
  expect(host.textContent).not.toContain("New accounts are closed");
  expect(host.textContent).toContain("Continue with email");
  online = true;
  await wait(8000);
  expect(host.textContent).toContain("Continue with Google");
});

it("asks at once when the network is back", async () => {
  await open("account");
  await wait(3500);
  const before = asked.length;
  online = true;
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    await jest.advanceTimersByTimeAsync(0);
  });
  expect(asked.length).toBeGreaterThan(before);
  expect(host.textContent).toContain("Continue with Google");
});

it("the plan is asked for again without a tap, in plain words", async () => {
  await open("thinking");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await wait(1100);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "No connection"
  );
  const before = asked.length;
  online = true;
  await wait(2100);
  expect(asked.length).toBe(before + 1);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});
