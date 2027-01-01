/**
 * @jest-environment jsdom
 *
 * Flag onboarding_free_exit: on the plans screen "Continue without a
 * subscription" is a full button like the main one. The words about money and
 * the plan list are the same either way.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { Ob3Flow } from "../Ob3Flow";
import { accountFacts, checkoutState } from "../ob3-api";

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
  fetchSavedAnswers: jest.fn(async () => null),
  saveAnswersRemote: jest.fn(async () => undefined),
  startGift: jest.fn(async () => ({ started: true })),
  checkoutState: jest.fn(),
  accountFacts: jest.fn(async () => null),
  startCheckout: jest.fn(),
  signInProviders: jest.fn(async () => []),
  publicSignupOpen: jest.fn(async () => true),
}));

const SESSION = { userId: "u1", verified: true, email: "a@example.com" };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  window.sessionStorage.clear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function mount(freeExit: boolean) {
  jest.mocked(accountFacts).mockResolvedValue(null);
  jest.mocked(checkoutState).mockResolvedValue({
    available: true,
    trialDays: { month: 14, year: 14 },
    ...(freeExit ? { freeExit } : {}),
  });
  await act(async () => {
    root.render(h(Ob3Flow, { session: SESSION, startStep: "plans" }));
  });
}

const exit = () =>
  Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "Continue without a subscription"
  )!;
const words = () => host.querySelector(".ob3-body")!.textContent;

it("flag off: the small link, as before", async () => {
  await mount(false);
  expect(exit().className).toBe("ob3-link xs");
});

it("flag on: the outline button of the same height, after the main one", async () => {
  await mount(true);
  expect(exit().className).toBe("ob3-pill ob3-exit");
  const main = host.querySelector(".ob3-cta")!;
  expect(main.textContent).toBe("Keep Pro · add card");
  expect(
    main.compareDocumentPosition(exit()) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  await act(async () => exit().click());
  expect(host.querySelector("[data-step]")!.getAttribute("data-step")).toBe(
    "opening"
  );
});

it("says the same about money and plans either way", async () => {
  await mount(false);
  const before = words();
  act(() => root.unmount());
  root = createRoot(host);
  await mount(true);
  expect(words()).toBe(before);
});
