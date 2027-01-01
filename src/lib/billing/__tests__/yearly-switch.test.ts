import { yearlySwitchState } from "@/lib/billing/yearly-switch";
import { newDate } from "@/lib/date-utils";

const NOW = newDate("2026-12-24T12:00:00.000Z");
const LATER = newDate("2027-01-10T00:00:00.000Z");
const EARLIER = newDate("2026-12-01T00:00:00.000Z");

const monthly = {
  plan: "PRO" as const,
  status: "ACTIVE" as const,
  interval: "month",
  currentPeriodEnd: LATER,
  cancelAtPeriodEnd: false,
  creemCustomerId: "cust_1",
  creemSubscriptionId: "sub_1",
  provider: "CREEM" as const,
  appleConflictSince: null,
  discountApplied: false,
};

const state = (over: object = {}, enabled = true) =>
  yearlySwitchState({ ...monthly, ...over }, enabled, NOW);

describe("yearlySwitchState", () => {
  it("offers the switch to an active monthly Pro, legacy provider included", () => {
    expect(state()).toBe("offer");
    expect(state({ provider: null })).toBe("offer");
  });

  it.each([
    ["already yearly", { interval: "year" }],
    ["a discounted plan", { discountApplied: true }],
    ["Lifetime", { plan: "LIFETIME", interval: null }],
    ["Free or Needt's trial (no paid row)", { plan: "FREE", interval: null }],
    ["an App Store subscription", { provider: "APPLE" }],
    ["a second bill from the App Store", { appleConflictSince: EARLIER }],
    ["a manual grant with no Creem customer", { creemCustomerId: null }],
    ["no Creem subscription", { creemSubscriptionId: null }],
    ["a pending payment", { status: "PAYMENT_PENDING" }],
    ["cancelled and over", { status: "CANCELED", currentPeriodEnd: EARLIER }],
  ])("shows nothing for %s", (_name, over) => {
    expect(state(over)).toBeNull();
  });

  it("shows nothing without a subscription row or while switched off", () => {
    expect(yearlySwitchState(null, true, NOW)).toBeNull();
    expect(state({}, false)).toBeNull();
  });

  it("asks a past due account to pay first", () => {
    expect(state({ status: "PAST_DUE" })).toBe("past_due");
    expect(state({ status: "PAYMENT_FAILED" })).toBe("past_due");
  });

  it("tells a cancelled but still active account what is possible", () => {
    expect(state({ cancelAtPeriodEnd: true })).toBe("cancelled");
    expect(state({ status: "CANCELED", cancelAtPeriodEnd: true })).toBe(
      "ended"
    );
  });
});
