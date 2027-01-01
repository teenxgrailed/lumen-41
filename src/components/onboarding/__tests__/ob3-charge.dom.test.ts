/**
 * @jest-environment jsdom
 *
 * What the plan and card steps say about money follows Creem's trial for the
 * chosen interval: a trial is named with its own date, 0 says it is charged at
 * checkout, an unread product promises nothing, and Lifetime never says that
 * nothing is charged.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { type TrialDays, chargeDay } from "@/lib/needt3/charge-words";

import { Ob3Flow } from "../Ob3Flow";
import { accountFacts, checkoutState, startCheckout } from "../ob3-api";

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
  accountFacts: jest.fn(),
  startCheckout: jest.fn(async () => "#checkout"),
  signInProviders: jest.fn(async () => []),
  publicSignupOpen: jest.fn(async () => true),
}));

const SESSION = { userId: "u1", verified: true, email: "a@example.com" };
const PROMISE = /nothing is charged|free days|first charge|first charged/i;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  window.sessionStorage.clear();
  jest.mocked(startCheckout).mockClear();
  account("on");
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function account(state: "on" | "used" | "none", student = false) {
  jest.mocked(accountFacts).mockResolvedValue({
    student,
    gift: {
      state,
      endsAt: state === "none" ? null : "2099-01-01T12:00:00.000Z",
    },
  });
}

async function mount(
  startStep: string,
  trialDays: { month: TrialDays; year: TrialDays }
) {
  jest.mocked(checkoutState).mockResolvedValue({ available: true, trialDays });
  await act(async () => {
    root.render(h(Ob3Flow, { session: SESSION, startStep }));
  });
}

async function press(label: RegExp) {
  const button = Array.from(host.querySelectorAll("button")).find((b) =>
    label.test(b.textContent ?? "")
  )!;
  await act(async () => {
    button.click();
  });
}

const line = () =>
  host.querySelector("[data-ob3-charge-line]")?.textContent ?? "";
const on = (days: number) => chargeDay(days);

describe("Ob3Flow charge words", () => {
  it("the plans step follows the chosen interval", async () => {
    await mount("plans", { month: 7, year: 30 });
    expect(line()).toBe(
      `30 free days from checkout, first charge on ${on(30)}.`
    );
    await press(/^Monthly$/);
    expect(line()).toBe(`7 free days from checkout, first charge on ${on(7)}.`);
  });

  it("a product with no trial says the gift days are not added", async () => {
    await mount("plans", { month: 14, year: 0 });
    expect(line()).toBe(
      "Pro is charged today. Your gift days are not added on top."
    );
    expect(host.textContent).not.toMatch(PROMISE);
    await press(/^Monthly$/);
    expect(line()).toContain(`first charge on ${on(14)}`);
  });

  it("an unread product promises nothing", async () => {
    await mount("plans", { month: null, year: null });
    expect(line()).toBe("Checkout shows what you pay today.");
    expect(host.textContent).not.toMatch(PROMISE);
  });

  it("Lifetime and Free carry no charge promise on the plans step", async () => {
    await mount("plans", { month: 14, year: 14 });
    await press(/^Lifetime/);
    expect(line()).toBe("Lifetime is charged at checkout.");
    expect(host.textContent).not.toMatch(PROMISE);
    await press(/^Free/);
    expect(line()).toBe("Free costs nothing.");
  });

  it("the card step names the date from the trial", async () => {
    await mount("card", { month: 0, year: 14 });
    expect(host.textContent).toContain(
      `Nothing is charged today. Your first payment is on ${on(14)}.`
    );
    expect(host.textContent).toContain(
      `Cancel any time before ${on(14)} and nothing is charged.`
    );
  });

  it("the card step with no trial says the card is charged", async () => {
    await mount("card", { month: 0, year: 0 });
    expect(host.textContent).toContain("Your card is charged today.");
    expect(host.textContent).not.toMatch(PROMISE);
  });

  it("the card step with an unread product promises nothing", async () => {
    await mount("card", { month: null, year: null });
    expect(host.textContent).not.toMatch(PROMISE);
  });

  it("the card step for Lifetime never says nothing is charged", async () => {
    await mount("plans", { month: 14, year: 14 });
    await press(/^Lifetime/);
    await press(/^Lifetime · /);
    expect(host.textContent).toContain("Charged now.");
    expect(host.textContent).not.toMatch(PROMISE);
  });

  it.each(["used", "none"] as const)(
    "does not say a gift runs when it is %s",
    async (state) => {
      account(state);
      await mount("plans", { month: 0, year: 0 });
      expect(host.textContent).not.toMatch(/gift runs until|gift active/i);
      expect(line()).toBe("Pro is charged at checkout.");
      await press(/^Free/);
      expect(host.textContent).toContain("Stay on Free");
    }
  );

  it("shows a student the student price on the plan and card steps", async () => {
    account("on", true);
    await mount("plans", { month: 0, year: 0 });
    expect(host.textContent).toContain("Billed $35.40 yearly");
    expect(host.textContent).toContain("Student price");
    await press(/^Keep Pro/);
    expect(host.textContent).toContain("Today$35.40");
    expect(host.textContent).not.toContain("$59");
  });

  it("asks for no checkout while the box is unticked", async () => {
    await mount("card", { month: 14, year: 14 });
    await press(/Continue to checkout/);
    expect(startCheckout).not.toHaveBeenCalled();
  });
});
