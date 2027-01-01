/**
 * @jest-environment jsdom
 *
 * The week is written as soon as the account is confirmed: somebody who closes
 * the page on the plans still finds it in Needt.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { openingAnswers } from "@/lib/onboarding/answers";

import { Ob3Flow } from "../Ob3Flow";
import { commitWeek, startGift } from "../ob3-api";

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
const order: string[] = [];
jest.mock("../ob3-api", () => ({
  checkoutState: jest.fn(async () => ({
    available: false,
    trialDays: { month: null, year: null },
  })),
  accountFacts: jest.fn(async () => null),
  browserZone: () => "UTC",
  fetchPlan: jest.fn(() => new Promise(() => undefined)),
  fetchSavedAnswers: jest.fn(async () => null),
  saveAnswersRemote: jest.fn(async () => undefined),
  startGift: jest.fn(),
  commitWeek: jest.fn(),
}));

const SESSION = { userId: "u1", verified: true, email: "a@example.com" };
const answers = { ...openingAnswers(), name: "Anna", picks: ["work0"] };

let host: HTMLDivElement;
let root: Root;

const openGift = async (a = answers) => {
  window.sessionStorage.setItem(
    "ob3-draft",
    JSON.stringify({ a, billing: "year", planSel: "pro" })
  );
  await act(async () => {
    root.render(h(Ob3Flow, { session: SESSION, startStep: "plans" }));
  });
};

beforeEach(() => {
  order.length = 0;
  window.sessionStorage.clear();
  window.localStorage.clear();
  jest.mocked(commitWeek).mockReset();
  jest.mocked(commitWeek).mockImplementation(async () => {
    order.push("week");
    return {} as never;
  });
  jest.mocked(startGift).mockImplementation(async () => {
    order.push("gift");
    return { started: true, endsAt: "2099-01-01T12:00:00.000Z" };
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("writes the week behind the plans, after the gift", async () => {
  await openGift();
  expect(order).toEqual(["gift", "week"]);
  expect(jest.mocked(commitWeek).mock.calls[0][0]).toMatchObject({
    name: "Anna",
    picks: ["work0"],
  });
});

it("a gift that could not be asked for does not cost the week", async () => {
  jest.mocked(startGift).mockRejectedValue(new Error("No connection"));
  await openGift();
  expect(commitWeek).toHaveBeenCalledTimes(1);
});

it("never writes the opening defaults, and a failed write shows nothing", async () => {
  jest.mocked(commitWeek).mockRejectedValue(new Error("Could not write"));
  await openGift();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await act(async () => root.unmount());
  root = createRoot(host);
  jest.mocked(commitWeek).mockClear();
  window.localStorage.clear();
  await openGift(openingAnswers());
  expect(commitWeek).not.toHaveBeenCalled();
});
