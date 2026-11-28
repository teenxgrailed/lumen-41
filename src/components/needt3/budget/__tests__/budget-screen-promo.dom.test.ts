/**
 * @jest-environment jsdom
 *
 * The "Needt Budget" promo with Open is a one-time intro for Pro: shown while
 * `budgetPromoSeen` is not stored (and stored as soon as it is shown), never
 * when it is. Free keeps the locked promo. Nothing here touches flags.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { BUDGET_PROMO_PREF } from "@/lib/needt3/budget";

import { BudgetScreen } from "../BudgetScreen";

const setPref = jest.fn();
let plan: { data?: { kind: string } } = {};
let settings: { data?: { prefs: Record<string, unknown> } } = {};

jest.mock("react-icons/fi", () => ({
  FiCheck: () => null,
  FiLock: () => null,
}));
jest.mock("react-icons/lu", () => ({ LuWallet: () => null }));
jest.mock("@/lib/needt3/hooks/plan", () => ({ usePlan: () => plan }));
jest.mock("@/lib/needt3/hooks/settings", () => ({
  useSetPref: () => setPref,
  useSettings: () => settings,
}));
jest.mock("@/lib/needt3/paywall", () => ({
  isPro: (k: string) => k === "pro",
  offersTrial: () => false,
}));
jest.mock("@/lib/use-store-distribution", () => ({
  useStoreDistribution: () => false,
}));
jest.mock("@/lib/needt3/pricing", () => ({
  priceStrings: () => ({ trialDays: 7 }),
}));
jest.mock("../../paywall", () => ({ openPaywall: jest.fn() }));
jest.mock("../../scenes", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createElement } = require("react");
  return {
    GlassCard: ({ children, ...p }: { children: unknown }) =>
      createElement("div", p, children),
    PxSky: ({ children }: { children: unknown }) =>
      createElement("div", null, children),
  };
});
jest.mock("@/components/providers/MotionRuntime", () => ({
  useNeedtReducedMotion: () => false,
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers();
  setPref.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
});

const view = () =>
  host.querySelector("[data-bd-view]")!.getAttribute("data-bd-view");

describe("Budget promo decision", () => {
  it("Pro who has seen the intro goes straight to the frame", () => {
    plan = { data: { kind: "pro" } };
    settings = { data: { prefs: { [BUDGET_PROMO_PREF]: true } } };
    act(() => root.render(h(BudgetScreen)));
    expect(view()).toBe("app");
    expect(host.querySelector("[data-bd-frame]")).not.toBeNull();
    expect(host.querySelector("[data-bd-promo]")).toBeNull();
    expect(setPref).not.toHaveBeenCalled();
  });

  it("Pro's first visit shows the intro once and stores it at once", () => {
    plan = { data: { kind: "pro" } };
    settings = { data: { prefs: {} } };
    act(() => root.render(h(BudgetScreen)));
    expect(view()).toBe("intro");
    expect(host.querySelector("[data-bd-promo-open]")).not.toBeNull();
    expect(setPref).toHaveBeenCalledTimes(1);
    expect(setPref).toHaveBeenCalledWith(BUDGET_PROMO_PREF, true);
  });

  it("Free keeps the locked promo and stores nothing", () => {
    plan = { data: { kind: "free" } };
    settings = { data: { prefs: {} } };
    act(() => root.render(h(BudgetScreen)));
    expect(view()).toBe("promo");
    expect(host.querySelector('[data-bd-promo="locked"]')).not.toBeNull();
    expect(setPref).not.toHaveBeenCalled();
  });
});
