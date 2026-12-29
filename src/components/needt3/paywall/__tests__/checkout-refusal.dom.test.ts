/**
 * @jest-environment jsdom
 *
 * When the server refuses a checkout with a sentence of its own (email not
 * confirmed, plan already active), the card says that sentence. It used to say
 * "check your connection" for everything.
 */
import { act, createElement as h } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import { ApiError, sendJson } from "@/lib/needt3/hooks/core";
import type { V3Plan } from "@/lib/needt3/hooks/plan";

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
jest.mock("@/lib/needt3/hooks/core", () => ({
  ...jest.requireActual("@/lib/needt3/hooks/core"),
  sendJson: jest.fn(),
}));
jest.mock("@/lib/needt3/hooks/account", () => ({
  startTrial: jest.fn(async () => ({ ok: true })),
}));
jest.mock("@/lib/notifications", () => ({
  notify: { error: jest.fn(), success: jest.fn(), info: jest.fn() },
}));
jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

const send = jest.mocked(sendJson);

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

async function openAndBuy() {
  await act(async () => {
    root.render(
      h(
        QueryClientProvider,
        { client: new QueryClient() },
        h(Paywall, { open: true, onClose: jest.fn() })
      )
    );
  });
  const box = host.querySelector<HTMLInputElement>("input[type=checkbox]")!;
  await act(async () => box.click());
  const cta = host.querySelector<HTMLButtonElement>("[data-pw-cta]")!;
  await act(async () => cta.click());
}

describe("Paywall checkout refusal", () => {
  it("says the server's sentence and offers no retry for a 4xx", async () => {
    send.mockRejectedValue(
      new ApiError(409, "Pro is already active on this account.")
    );
    await openAndBuy();
    const status = host.querySelector("[data-pw-error]")!;
    expect(status.textContent).toContain(
      "Pro is already active on this account."
    );
    expect(host.querySelector("[data-pw-retry]")).toBeNull();
  });

  it.each([
    [409, "PAYMENT_RECEIVED", "Your payment went through."],
    [409, "PAYMENT_PROCESSING", "A payment is still being processed."],
    [502, "CHECKOUT_UNCHECKED", "We couldn't check your last checkout."],
  ])(
    "says only the server's sentence when money may have moved (%i %s)",
    async (status, code, sentence) => {
      send.mockRejectedValue(new ApiError(status, sentence, code));
      await openAndBuy();
      const shown = host.querySelector("[data-pw-error] .pw-state-t")!;
      expect(shown.textContent).toBe(sentence);
    }
  );

  it("keeps Retry for a server-side failure", async () => {
    send.mockRejectedValue(new ApiError(502, "Could not start checkout."));
    await openAndBuy();
    expect(host.querySelector("[data-pw-error]")!.textContent).toContain(
      "Could not start checkout."
    );
    expect(host.querySelector("[data-pw-retry]")).not.toBeNull();
  });
});

describe("Paywall after the payment page", () => {
  it("works again when the browser restores the page", async () => {
    send.mockResolvedValue({ url: "#checkout" });
    await openAndBuy();
    const cta = () => host.querySelector<HTMLButtonElement>("[data-pw-cta]")!;
    expect(cta().disabled).toBe(true);
    const restored = new Event("pageshow");
    Object.defineProperty(restored, "persisted", { value: true });
    await act(async () => {
      window.dispatchEvent(restored);
    });
    expect(cta().disabled).toBe(false);
  });
});
