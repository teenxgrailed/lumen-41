/**
 * What the Ob3Flow suites share: the screen in jsdom, the taps on it and the
 * date. The API stub is ob3-api-mock.ts.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { Ob3Flow, type Ob3Session } from "../Ob3Flow";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

export const SESSION: Ob3Session = {
  userId: "u1",
  verified: true,
  email: "a@example.com",
};

/** Monday 4 January 2027, 08:00. Only the date is faked: timers stay real. */
export const MONDAY = new Date(2027, 0, 4, 8, 0);
export const freezeDate = (now: Date = MONDAY) =>
  jest.useFakeTimers({
    now,
    doNotFake: [
      "cancelAnimationFrame",
      "cancelIdleCallback",
      "clearImmediate",
      "clearInterval",
      "clearTimeout",
      "hrtime",
      "nextTick",
      "performance",
      "queueMicrotask",
      "requestAnimationFrame",
      "requestIdleCallback",
      "setImmediate",
      "setInterval",
      "setTimeout",
    ],
  });

export let host: HTMLDivElement;
let root: Root | null = null;

export const mount = async (
  startStep?: string,
  session: Ob3Session | null = null
) => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(h(Ob3Flow, { session, startStep }));
  });
};

export const unmount = () => {
  if (!root) return;
  act(() => root!.unmount());
  root = null;
  host.remove();
};

export const step = () => host.querySelector(".ob3")!.getAttribute("data-step");

export const button = (label: string) =>
  Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === label || b.ariaLabel === label
  ) as HTMLButtonElement | undefined;

export const tap = (label: string) => act(async () => button(label)!.click());

export const cta = () => host.querySelector<HTMLButtonElement>(".ob3-cta")!;

export const forward = () => act(async () => cta().click());

export const type = (el: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });

/** The one field of the first screen. */
export const lineBox = () =>
  host.querySelector<HTMLInputElement>(
    'input[aria-label="One thing you have to do this week"]'
  )!;

export const timeBox = () =>
  host.querySelector<HTMLInputElement>('input[type="time"]');

/** Types the line and places it: the week screen. */
export const place = async (line: string) => {
  await type(lineBox(), line);
  await forward();
};

export const press = (key: string, on: Element = document.body) =>
  act(async () => {
    on.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });

const walk = (go: () => void) =>
  act(async () => {
    const walked = new Promise((r) =>
      window.addEventListener("popstate", r, { once: true })
    );
    go();
    await walked;
  });
export const browserBack = () => walk(() => window.history.back());
export const browserForward = () => walk(() => window.history.forward());

/** This tab's draft. */
export const tabDraft = () =>
  JSON.parse(window.sessionStorage.getItem("ob3-draft") ?? "null");

export const createByEmail = async () => {
  await tap("Continue with email");
  await act(async () =>
    host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()
  );
  await type(
    host.querySelector<HTMLInputElement>('input[aria-label="Email"]')!,
    "a@example.com"
  );
  await type(
    host.querySelector<HTMLInputElement>('input[aria-label="Password"]')!,
    "long enough"
  );
  await tap("Create account");
};
