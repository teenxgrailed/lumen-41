/**
 * @jest-environment jsdom
 *
 * Onboarding in a store build (iOS app, Mac App Store): no screen of it sells
 * anything, and a saved link to the old plan or card screen lands on the end.
 */
import { act } from "react";

import { stepFromAddress } from "../ob3-steps";
import {
  SESSION,
  createByEmail,
  forward,
  host,
  mount,
  place,
  press,
  step,
  tap,
  unmount,
} from "./ob3-harness";

jest.mock("@/styles/onboarding/ob3-desk.css", () => ({}));
jest.mock("@/styles/onboarding/ob3.css", () => ({}));
jest.mock("@/styles/onboarding-entry.css", () => ({}));
jest.mock("@/lib/needt3/fonts", () => ({ V3_FONT_CLASSES: "" }));
jest.mock("next-auth/react", () => ({ signIn: jest.fn(async () => ({})) }));
jest.mock("../WarmApp", () => ({ WarmApp: () => null }));
jest.mock("../Ob3Sky", () => ({ Ob3Sky: () => null }));
jest.mock("../ob3-api", () => jest.requireActual("./ob3-api-mock").apiMock());

const STORE = { platform: "mac-swift", distribution: "appstore" };

/** Words and shapes that sell something or ask for a card. */
const SELLING =
  /keep pro\b|choose a plan|checkout|credit card|card number|nothing is charged|first charge|one-time|\bsave \d|[$€£]\s?\d|\bCHF\b|\/ ?(month|year|mo)\b|per (month|year)|withdrawal|creem|pricing|see what.s in pro/i;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/start");
  (window as unknown as { __needtNative?: unknown }).__needtNative = STORE;
});

afterEach(() => {
  unmount();
  delete (window as unknown as { __needtNative?: unknown }).__needtNative;
  window.history.replaceState(null, "", "/");
});

function expectNoPurchaseUi() {
  expect(host.textContent).not.toMatch(SELLING);
  const hrefs = Array.from(host.querySelectorAll("a[href]")).map((a) =>
    a.getAttribute("href")
  );
  expect(
    hrefs.filter((x) => /needt\.app|checkout|pricing/i.test(x ?? ""))
  ).toEqual([]);
}

it("no screen up to the inbox sells anything", async () => {
  await mount();
  expectNoPurchaseUi();
  await place("Call the landlord");
  for (const screen of ["week", "cats", "days"]) {
    expect(step()).toBe(screen);
    expectNoPurchaseUi();
    await forward();
  }
  expect(step()).toBe("account");
  expectNoPurchaseUi();
  await createByEmail();
  expect(step()).toBe("verify");
  expectNoPurchaseUi();
});

it("the examples sell nothing either", async () => {
  await mount();
  await tap("Nothing comes to mind");
  expectNoPurchaseUi();
});

it.each(["plans", "card", "gift", "bar"])(
  "a saved link to the old %s screen lands on the end",
  async (old) => {
    await mount(stepFromAddress(old), SESSION);
    expect(step()).toBe("opening");
    expect(host.textContent).toMatch(/Opening your week/);
    expectNoPurchaseUi();
  }
);

it("at the end there is no way back", async () => {
  window.history.replaceState(null, "", "/start?billing=success&step=opening");
  await mount("opening", SESSION);
  expect(host.querySelector(".ob3-back")).toBeNull();
  await act(async () => undefined);
  await press("Escape");
  expect(step()).toBe("opening");
  const phases = Array.from(
    host.querySelectorAll<HTMLButtonElement>(".ob3-ph")
  );
  expect(phases.length).toBeGreaterThan(0);
  expect(phases.every((b) => b.disabled)).toBe(true);
});
