/**
 * The alert for money taken with nothing granted. The real operations alert
 * runs underneath; Redis, mail, Sentry and the database are faked.
 */
import * as Sentry from "@sentry/node";

import { reportPaidNotGranted } from "@/lib/creem/paid-not-granted";
import { processCreemBillingEvent } from "@/lib/creem/webhook-processor";
import { EmailService } from "@/lib/email/email-service";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

jest.mock("@sentry/node", () => ({ captureMessage: jest.fn() }));
jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));
jest.mock("@/lib/email/email-service", () => ({
  EmailService: { sendEmail: jest.fn() },
}));
const slots = new Set<string>();
jest.mock("@/lib/queue/connection", () => ({
  getRedisConnection: () => ({
    set: async (key: string) => {
      if (slots.has(key)) return null;
      slots.add(key);
      return "OK";
    },
  }),
}));

type Row = {
  creemCheckoutId: string;
  userId: string;
  alertedAt: Date | null;
};
const rows: Row[] = [];
jest.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: jest.fn(),
    creemCheckoutAttempt: {
      findUnique: jest.fn(
        async ({ where }) =>
          rows.find((r) => r.creemCheckoutId === where.creemCheckoutId) ?? null
      ),
      updateMany: jest.fn(async ({ where, data }) => {
        const hit = rows.filter(
          (r) =>
            r.creemCheckoutId === where.creemCheckoutId &&
            (!("alertedAt" in where) || r.alertedAt === where.alertedAt)
        );
        for (const r of hit) r.alertedAt = data.alertedAt;
        return { count: hit.length };
      }),
    },
  },
}));

const send = EmailService.sendEmail as jest.Mock;
const MESSAGE =
  "Paid but no plan granted. Account user_1, Creem checkout ch_1.";
let consoleError: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  slots.clear();
  rows.length = 0;
  rows.push({ creemCheckoutId: "ch_1", userId: "user_1", alertedAt: null });
  send.mockResolvedValue({ jobId: "job" });
  delete process.env.NEEDT_ALERT_EMAIL;
  consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => consoleError.mockRestore());

const report = () =>
  reportPaidNotGranted({ checkoutId: "ch_1", accountId: "user_1" });

describe("the paid, not granted alert", () => {
  it("mails hello@needt.app when no alert address is set", async () => {
    await report();

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].to).toBe("hello@needt.app");
    expect(Sentry.captureMessage).toHaveBeenCalledWith(MESSAGE, "fatal");
    expect(logger.error).toHaveBeenCalledWith(
      "Paid but no plan granted",
      { accountId: "user_1", checkoutId: "ch_1" },
      "CreemPaidNotGranted"
    );
    /* The database logger stores nothing at level "none". */
    expect(consoleError).toHaveBeenCalledWith(MESSAGE);
  });

  it("goes to NEEDT_ALERT_EMAIL when that is set", async () => {
    process.env.NEEDT_ALERT_EMAIL = "owner@example.test";
    await report();
    expect(send.mock.calls[0][0].to).toBe("owner@example.test");
  });

  it("is a transactional mail carrying only the two ids", async () => {
    await report();

    const mail = send.mock.calls[0][0];
    expect(mail).not.toHaveProperty("commercial");
    expect(mail).not.toHaveProperty("unsubscribeUrl");
    expect(mail.text).toContain(MESSAGE);
    expect(mail.text).not.toMatch(/unsubscribe|checkout\.creem\.io|\$/i);
    expect(mail.text.match(/@/g) ?? []).toHaveLength(0);
  });

  it("is sent once per checkout", async () => {
    await report();
    slots.clear(); // the five-minute Redis slot has passed
    await report();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("is tried again after a send that failed", async () => {
    send.mockRejectedValueOnce(new Error("resend down"));
    await report();
    expect(rows[0].alertedAt).toBeNull();
    slots.clear();
    await report();

    expect(send).toHaveBeenCalledTimes(2);
    expect(rows[0].alertedAt).toBeInstanceOf(Date);
  });

  it("never fails the request that noticed", async () => {
    (prisma.creemCheckoutAttempt.findUnique as jest.Mock).mockRejectedValueOnce(
      new Error("db")
    );
    await expect(report()).resolves.toBeUndefined();
  });
});

describe("a completed checkout the webhook refuses", () => {
  beforeEach(() => {
    process.env.CREEM_PRODUCT_PRO_MONTHLY = "prod_pm";
    process.env.CREEM_PRODUCT_LIFETIME = "prod_life";
  });

  async function event(reason: string) {
    (prisma.$transaction as jest.Mock).mockResolvedValue({
      processed: false,
      reason,
    });
    await processCreemBillingEvent({
      id: "evt_1",
      createdAt: 1_728_734_327_355,
      eventType: "checkout.completed",
      object: {
        id: "ch_1",
        product: { id: "prod_pm" },
        subscription: "sub_1",
        customer: { id: "cust_1", email: "buyer@example.test" },
      },
    });
    // The alert is not awaited by the webhook.
    await new Promise((resolve) => setImmediate(resolve));
  }

  it.each(["subscription_identity_mismatch", "missing_user"])(
    "raises the alert: %s",
    async (reason) => {
      await event(reason);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0].text).not.toContain("buyer@example.test");
    }
  );

  it.each(["replayed_event", "stale_event", "lifetime_preserved"])(
    "stays quiet when nothing is owed: %s",
    async (reason) => {
      await event(reason);
      expect(send).not.toHaveBeenCalled();
    }
  );
});
