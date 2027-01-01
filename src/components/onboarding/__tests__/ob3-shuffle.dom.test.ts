/**
 * @jest-environment jsdom
 *
 * The week step: a shuffle is saved with the answers, so it reaches the
 * commit and survives a redirect.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { Ob3Flow } from "../Ob3Flow";
import { fetchPlan } from "../ob3-api";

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
jest.mock("../ob3-api", () => ({
  browserZone: () => "UTC",
  fetchPlan: jest.fn(() => new Promise(() => undefined)),
  saveAnswersRemote: jest.fn(async () => undefined),
  signInProviders: jest.fn(async () => []),
  publicSignupOpen: jest.fn(async () => true),
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  window.sessionStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("Shuffle is saved with the answers and asked of the planner", async () => {
  await act(async () => {
    root.render(h(Ob3Flow, { session: null, startStep: "week" }));
  });
  const shuffle = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "Shuffle"
  )!;
  await act(async () => shuffle.click());
  const draft = JSON.parse(window.sessionStorage.getItem("ob3-draft")!);
  expect(draft.a.seed).toBe(1);
  expect(jest.mocked(fetchPlan).mock.calls.at(-1)).toEqual([draft.a, 1]);
});
