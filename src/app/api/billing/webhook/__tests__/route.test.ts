import { NextRequest, NextResponse } from "next/server";

import * as Sentry from "@sentry/nextjs";

import { logger } from "@/lib/logger";

import { POST } from "../route";

let answer = 200;
const processBilling = jest.fn();
const processRevocation = jest.fn();

jest.mock("@sentry/nextjs", () => ({ captureMessage: jest.fn() }));
jest.mock("@creem_io/nextjs", () => ({
  Webhook:
    (options: Record<string, (event: unknown) => Promise<void>>) =>
    async () => {
      await options.onCheckoutCompleted({ webhookId: "evt_1" });
      await options.onSubscriptionPaid({ webhookId: "evt_2" });
      await options.onRefundCreated({ webhookId: "evt_3" });
      return NextResponse.json({ message: "x" }, { status: answer });
    },
}));
jest.mock("@/lib/creem/webhook-processor", () => ({
  processCreemBillingEvent: (...args: unknown[]) => processBilling(...args),
}));
jest.mock("@/lib/creem/revocation", () => ({
  processCreemRevocationEvent: (...args: unknown[]) =>
    processRevocation(...args),
}));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

const request = () =>
  new NextRequest("http://localhost/api/billing/webhook", { method: "POST" });

beforeEach(() => {
  jest.clearAllMocks();
  answer = 200;
  process.env.CREEM_WEBHOOK_SECRET = "whsec_test";
  processRevocation.mockResolvedValue({
    processed: true,
    outcome: "revoked",
  });
});

describe("Creem webhook logging", () => {
  it("logs an error when a completed payment granted nothing", async () => {
    processBilling.mockResolvedValue({
      processed: false,
      reason: "missing_user",
    });
    await POST(request());
    expect(logger.error).toHaveBeenCalledWith(
      "Creem payment completed but no plan was granted",
      expect.objectContaining({
        eventType: "checkout.completed",
        reason: "missing_user",
        webhookId: "evt_1",
      }),
      "CreemWebhookAPI"
    );
  });

  it("keeps replays and stale events at warning level", async () => {
    processBilling.mockResolvedValue({
      processed: false,
      reason: "replayed_event",
    });
    await POST(request());
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      "Ignored Creem billing event",
      expect.objectContaining({ reason: "replayed_event" }),
      "CreemWebhookAPI"
    );
  });

  it("does not raise an error for a renewal that changed nothing", async () => {
    processBilling.mockImplementation(async (event: { eventType: string }) =>
      event.eventType === "checkout.completed"
        ? { processed: true }
        : { processed: false, reason: "subscription_identity_mismatch" }
    );
    await POST(request());
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("logs an error when a refund found no subscription to revoke", async () => {
    processBilling.mockResolvedValue({ processed: true });
    processRevocation.mockResolvedValue({
      processed: false,
      outcome: "missing_subscription",
    });
    await POST(request());
    expect(logger.error).toHaveBeenCalledWith(
      "Creem refund or dispute matched no subscription",
      expect.objectContaining({ outcome: "missing_subscription" }),
      "CreemWebhookAPI"
    );
  });
});

describe("what Sentry is told", () => {
  const names = () =>
    (Sentry.captureMessage as jest.Mock).mock.calls.map(
      ([, context]) => context.tags.payment_alert
    );

  beforeEach(() => processBilling.mockResolvedValue({ processed: true }));

  it("names a refund that took no plan back", async () => {
    processRevocation.mockResolvedValue({
      processed: false,
      outcome: "missing_subscription",
    });
    await POST(request());
    expect(names()).toEqual(["refund-not-applied"]);
  });

  it("names a webhook we failed to process", async () => {
    answer = 500;
    await POST(request());
    expect(names()).toEqual(["webhook-failed"]);
  });

  it("names a webhook that lost its secret", async () => {
    delete process.env.CREEM_WEBHOOK_SECRET;
    expect((await POST(request())).status).toBe(503);
    expect(names()).toEqual(["webhook-failed"]);
  });

  it("says nothing about a wrong signature or a normal event", async () => {
    await POST(request());
    answer = 400;
    await POST(request());
    expect(names()).toEqual([]);
  });
});
