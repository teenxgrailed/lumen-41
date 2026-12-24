/**
 * @jest-environment jsdom
 *
 * No buy screen asks for a checkout while the withdrawal box is unticked:
 * the desktop paywall, the phone paywall and the price buttons in Settings.
 * (Onboarding's card step: ob3-charge.dom.test.ts.) Each one also names
 * Creem's trial from the same answer.
 */
import { act, createElement as h } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import { startCheckout } from "@/lib/needt3/hooks/account";
import { sendJson } from "@/lib/needt3/hooks/core";
import type { V3Plan } from "@/lib/needt3/hooks/plan";

import { PkPaywall } from "../../phone/overlays/Paywall";
import { PlanSection } from "../../settings/PlanSection";
import { Paywall } from "../Paywall";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const planData: Partial<V3Plan> = {
  kind: "free",
  configured: true,
  checkoutEnabled: true,
  lifetimeAvailable: true,
  trialEligible: false,
};

jest.mock("@/lib/needt3/hooks/plan", () => ({
  usePlan: () => ({ data: planData, refetch: jest.fn() }),
}));
jest.mock("@/lib/needt3/hooks/pro-trial", () => ({
  useProTrial: () => ({ month: 7, year: 0 }),
}));
jest.mock("@/lib/needt3/hooks/core", () => ({
  ...jest.requireActual("@/lib/needt3/hooks/core"),
  sendJson: jest.fn(),
}));
jest.mock("@/lib/needt3/hooks/account", () => ({
  startTrial: jest.fn(async () => ({ ok: true })),
  startCheckout: jest.fn(async () => ({ ok: true })),
  openBillingPortal: jest.fn(async () => ({ ok: true })),
}));
jest.mock("@/lib/notifications", () => ({
  notify: { error: jest.fn(), success: jest.fn(), info: jest.fn() },
}));
jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  jest.clearAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function show(node: React.ReactNode) {
  await act(async () => {
    root.render(h(QueryClientProvider, { client: new QueryClient() }, node));
  });
}

async function click(selector: string) {
  const el = document.querySelector<HTMLElement>(selector)!;
  expect(el).not.toBeNull();
  await act(async () => el.click());
}

const noCheckout = () => {
  expect(sendJson).not.toHaveBeenCalled();
  expect(startCheckout).not.toHaveBeenCalled();
};

describe("buy screens with the box unticked", () => {
  it("desktop paywall: no request, and yearly says charged at checkout", async () => {
    await show(h(Paywall, { open: true, onClose: jest.fn() }));
    await click("[data-pw-cta]");
    noCheckout();
    expect(document.body.textContent).toContain("charged at checkout");
    expect(document.body.textContent).toContain("Paid by card at checkout");
  });

  it("desktop paywall: monthly names its free days", async () => {
    await show(
      h(Paywall, { open: true, onClose: jest.fn(), cycle: "monthly" })
    );
    expect(document.body.textContent).toContain("first charged on");
    expect(document.body.textContent).toContain(
      "7 free days, then paid by card"
    );
  });

  it("phone paywall: no request", async () => {
    await show(h(PkPaywall, { open: true, onClose: jest.fn() }));
    await click("[data-pw-cta]");
    noCheckout();
  });

  it("Settings price buttons: no request, and they say when it is charged", async () => {
    await show(h(PlanSection));
    for (const id of ["monthly", "annual", "lifetime"]) {
      await click(`[data-settings-price="${id}"]`);
    }
    noCheckout();
    expect(host.textContent).toContain(
      "Monthly has 7 free days before the first charge. Yearly is charged at checkout."
    );
  });
});
