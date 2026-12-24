/**
 * @jest-environment jsdom
 *
 * Back from the confirmation link in a tab with no draft (a new tab, another
 * browser): /start carries on from what the account saved and never writes
 * the opening defaults over it.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { startingAnswers } from "@/lib/onboarding/answers";

import { Ob3Flow } from "../Ob3Flow";
import { fetchSavedAnswers, saveAnswersRemote } from "../ob3-api";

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
  fetchSavedAnswers: jest.fn(),
  saveAnswersRemote: jest.fn(async () => undefined),
  startGift: jest.fn(async () => ({
    started: true,
    endsAt: "2099-01-01T00:00:00.000Z",
  })),
  signInProviders: jest.fn(async () => []),
  publicSignupOpen: jest.fn(async () => true),
}));

const SESSION = { userId: "u1", verified: true, email: "a@example.com" };
const MINE = { ...startingAnswers(), name: "Sam", areas: ["work"] };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  jest.clearAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/start?step=gift&from=confirm");
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  window.history.replaceState(null, "", "/");
});

const mount = () =>
  act(async () => {
    root.render(h(Ob3Flow, { session: SESSION, startStep: "gift" }));
  });

const draftName = () =>
  JSON.parse(window.sessionStorage.getItem("ob3-draft")!).a.name;

it("with no draft, the saved answers are what the gift step keeps", async () => {
  jest.mocked(fetchSavedAnswers).mockResolvedValue(MINE);
  await mount();
  expect(saveAnswersRemote).toHaveBeenCalledTimes(1);
  expect(saveAnswersRemote).toHaveBeenCalledWith(MINE);
  expect(draftName()).toBe("Sam");
});

it("this tab's own answers win, on the gift step too", async () => {
  window.sessionStorage.setItem("ob3-draft", JSON.stringify({ a: MINE }));
  await mount();
  expect(fetchSavedAnswers).not.toHaveBeenCalled();
  expect(saveAnswersRemote).toHaveBeenCalledWith(MINE);
});

it("with nothing to plan from it asks, and writes no default week", async () => {
  jest.mocked(fetchSavedAnswers).mockResolvedValue(null);
  await mount();
  expect(saveAnswersRemote).not.toHaveBeenCalled();
  expect(host.textContent).toMatch(/What should we call you/);
});
