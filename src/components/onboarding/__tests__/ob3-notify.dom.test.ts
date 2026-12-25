/**
 * @jest-environment jsdom
 *
 * The notify step: "Not now" saves reminders as off, "Turn on reminders" keeps
 * the chosen time.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { Ob3Flow } from "../Ob3Flow";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/styles/onboarding/ob3-desk.css", () => ({}));
jest.mock("@/styles/onboarding/ob3.css", () => ({}));
jest.mock("@/styles/v3-entry.css", () => ({}));
jest.mock("@/lib/needt3/fonts", () => ({ V3_FONT_CLASSES: "" }));
jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("../Ob3Sky", () => ({ Ob3Sky: () => null }));
jest.mock("@/components/needt3/phone/auth/BarStyleStep", () => ({
  BarStyleStep: () => null,
}));
jest.mock("../ob3-api", () => ({
  browserZone: () => "UTC",
  fetchPlan: jest.fn(() => new Promise(() => undefined)),
  saveAnswersRemote: jest.fn(async () => undefined),
  signInProviders: jest.fn(async () => []),
  publicSignupOpen: jest.fn(async () => true),
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  window.sessionStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(h(Ob3Flow, { session: null, startStep: "notify" }));
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const press = async (label: string) => {
  const button = Array.from(host.querySelectorAll("button")).find((b) =>
    b.textContent?.startsWith(label)
  )!;
  await act(async () => button.click());
};

const saved = () =>
  JSON.parse(window.sessionStorage.getItem("ob3-draft")!).a.reminders;

it('"Not now" saves reminders as off', async () => {
  await press("Not now");
  expect(saved()).toBe("off");
});

it('"Turn on reminders" keeps them on', async () => {
  await press("Turn on reminders");
  expect(saved()).toBe("5");
});
