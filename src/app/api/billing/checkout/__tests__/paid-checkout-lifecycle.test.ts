/**
 * A checkout from "opened" to "granted", "refused" or "refunded": the real
 * route, webhook processor, revocation and Lifetime cap, with only prisma and
 * Creem faked. The question each case asks: can this account buy now?
 */
import { NextRequest } from "next/server";

import { POST } from "@/app/api/billing/checkout/route";
import { raiseOperationsAlert } from "@/services/operations/alerts";

import { getCreemClient } from "@/lib/creem/client";
import { processCreemRevocationEvent } from "@/lib/creem/revocation";
import { processCreemBillingEvent } from "@/lib/creem/webhook-processor";

jest.mock("@/lib/auth/api-auth", () => ({
  authenticateRequest: jest.fn().mockResolvedValue({ userId: "u1" }),
}));
jest.mock("@/lib/creem/client", () => ({ getCreemClient: jest.fn() }));
jest.mock("@/lib/creem/config", () => ({
  NEEDT_PRICING: { lifetime: { cap: 300 } },
  getCreemProductId: (s: { plan: string }) =>
    s.plan === "lifetime" ? "prod_life" : "prod_pm",
  getCreemProductIds: () => ({
    proMonthly: "prod_pm",
    proYearly: "prod_py",
    lifetime: "prod_life",
  }),
  isCreemConfigured: () => true,
}));
jest.mock("@/lib/students/student-service", () => ({
  studentDiscountForCheckout: jest.fn().mockResolvedValue(null),
}));
jest.mock("@/lib/sandbox/guard", () => ({
  refuseSandbox: jest.fn().mockResolvedValue(null),
}));
jest.mock("@/lib/feature-flags", () => ({
  isFeatureEnabled: jest.fn().mockResolvedValue(true),
}));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));
jest.mock("@/lib/security/rate-limit", () => ({
  accountRule: jest.fn(),
  enforceRateLimits: jest.fn().mockResolvedValue(null),
  ipRule: jest.fn(),
}));
jest.mock("@/lib/umami-server", () => ({
  purchasePlan: () => null,
  sendUmamiPurchase: jest.fn(),
}));
jest.mock("@/lib/creem/pending-cancel", () => ({
  settlePendingCreemCancel: jest.fn(),
}));
/* The alert itself is tested in lib/creem/__tests__/payment-alerts.test.ts. */
jest.mock("@/services/operations/alerts", () => ({
  raiseOperationsAlert: jest.fn().mockResolvedValue(true),
}));

/* eslint-disable @typescript-eslint/no-explicit-any */
const db: any = {};
let inTransaction = false;
/** For each forgotten checkout, whether it happened inside a transaction. */
const forgotten: boolean[] = [];

jest.mock("@/lib/prisma", () => {
  const p: any = {
    $executeRaw: jest.fn(),
    $transaction: async (fn: any) => {
      inTransaction = true;
      try {
        return await fn(p);
      } finally {
        inTransaction = false;
      }
    },
    user: {
      findUnique: async () => ({
        id: "u1",
        email: "a@example.test",
        emailVerified: new Date(),
        name: null,
      }),
      update: async () => ({}),
    },
    subscription: {
      findFirst: async () => db.sub && { ...db.sub },
      findUnique: async () => db.sub && { ...db.sub },
      count: async () => (db.sub?.plan === "LIFETIME" ? 1 : 0),
      upsert: async ({ create, update }: any) => {
        db.sub = db.sub
          ? { ...db.sub, ...update }
          : { id: "row1", cancelAtPeriodEnd: false, ...create };
        return db.sub;
      },
      update: async ({ data }: any) => (db.sub = { ...db.sub, ...data }),
    },
    creemSubscriptionCursor: {
      findUnique: async ({ where }: any) =>
        db.cursors[where.userId_creemSubscriptionId.creemSubscriptionId] ??
        null,
      upsert: async ({ where, create, update }: any) => {
        const id = where.userId_creemSubscriptionId.creemSubscriptionId;
        db.cursors[id] = db.cursors[id]
          ? { ...db.cursors[id], ...update }
          : create;
      },
    },
    creemWebhookEvent: {
      createMany: async ({ data }: any) => {
        if (db.events.has(data[0].id)) return { count: 0 };
        db.events.set(data[0].id, data[0]);
        return { count: 1 };
      },
      findUnique: async ({ where }: any) => db.events.get(where.id) ?? null,
    },
    lifetimeHold: {
      findUnique: async () => db.hold && { ...db.hold },
      findFirst: async () => db.hold && { ...db.hold },
      count: async () => 0,
      create: async ({ data }: any) =>
        (db.hold = {
          id: "h1",
          status: "CREATING",
          creemCheckoutId: null,
          checkoutUrl: null,
          ...data,
        }),
      update: async ({ data }: any) => (db.hold = { ...db.hold, ...data }),
      updateMany: async ({ data }: any) => {
        if (db.hold) db.hold = { ...db.hold, ...data };
      },
    },
    creemCheckoutAttempt: {
      findMany: async ({ where }: any) =>
        db.attempts.filter((a: any) => a.userId === where.userId).reverse(),
      findUnique: async ({ where }: any) =>
        db.attempts.find(
          (a: any) => a.creemCheckoutId === where.creemCheckoutId
        ) ?? null,
      upsert: async ({ create }: any) => {
        if (
          db.attempts.some(
            (a: any) => a.creemCheckoutId === create.creemCheckoutId
          )
        )
          return;
        db.attempts.push({
          createdAt: new Date(),
          alertedAt: null,
          ...create,
        });
      },
      updateMany: async () => ({ count: 0 }),
      deleteMany: async ({ where }: any) => {
        forgotten.push(inTransaction);
        db.attempts = db.attempts.filter(
          (a: any) => a.creemCheckoutId !== where.creemCheckoutId
        );
      },
    },
  };
  return { prisma: p };
});

const atCreem = new Map<string, any>();

beforeEach(() => {
  db.sub = null;
  db.hold = null;
  db.cursors = {};
  db.events = new Map();
  db.attempts = [];
  forgotten.length = 0;
  atCreem.clear();
  let n = 0;
  (getCreemClient as jest.Mock).mockReturnValue({
    checkouts: {
      create: async (req: any) => {
        n += 1;
        const c = {
          id: `ch_${n}`,
          status: "pending",
          checkoutUrl: `https://c.test/${n}`,
          req,
        };
        atCreem.set(c.id, c);
        return c;
      },
      retrieve: async (id: string) => atCreem.get(id),
    },
  });
});

async function buy(plan: "pro" | "lifetime") {
  const res = (await POST(
    new NextRequest("http://localhost/api/billing/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        plan,
        ...(plan === "pro" ? { interval: "month" } : {}),
        withdrawalWaiver: true,
      }),
    })
  ))!;
  return { status: res.status, code: (await res.json()).code };
}

let t = Date.parse("2026-12-24T10:00:00Z");
function completed(id: string, subscription?: string) {
  const c = atCreem.get(id);
  c.status = "completed";
  if (subscription) c.subscription = subscription;
  return {
    id: `evt_${id}`,
    createdAt: (t += 1000),
    eventType: "checkout.completed" as const,
    object: {
      id,
      request_id: c.req.requestId,
      product: { id: c.req.productId },
      customer: { id: "cust_1" },
      subscription: subscription ? { id: subscription } : undefined,
      metadata: c.req.metadata,
    },
  };
}

function refund(extra: Record<string, unknown> = {}) {
  return processCreemRevocationEvent({
    id: `ref_${(t += 1000)}`,
    createdAt: t,
    eventType: "refund.created",
    object: {
      customer: { id: "cust_1" },
      refund_amount: 100,
      refund_currency: "USD",
      transaction: { amount_paid: 100, currency: "USD" },
      order: { amount: 100, amount_paid: 100, currency: "USD" },
      ...extra,
    },
  });
}

const ids = () => db.attempts.map((a: any) => a.creemCheckoutId);

/** A row a granted checkout left behind (opened before this shipped, say). */
function leftBehind(id: string) {
  db.attempts.push({
    creemCheckoutId: id,
    userId: "u1",
    checkoutUrl: `https://c.test/${id}`,
    createdAt: new Date(),
    alertedAt: null,
  });
}

const OPEN = { status: 200 };
const PAID = { status: 409, code: "PAYMENT_RECEIVED" };

function canceled(sub: string) {
  return processCreemBillingEvent({
    id: `evt_cancel_${sub}`,
    createdAt: (t += 1000),
    eventType: "subscription.canceled",
    object: {
      id: sub,
      product: { id: "prod_pm" },
      customer: { id: "cust_1" },
      current_period_end_date: "2027-01-24T00:00:00Z",
      metadata: { referenceId: "u1" },
    },
  });
}

describe("a granted checkout", () => {
  it.each(["pro", "lifetime"] as const)(
    "%s is forgotten inside the grant's transaction",
    async (plan) => {
      await buy(plan);
      await processCreemBillingEvent(
        completed("ch_1", plan === "pro" ? "sub_1" : undefined)
      );
      expect(ids()).toEqual([]);
      expect(forgotten).toEqual([true]);
    }
  );

  it("leaves a Lifetime owner answered as one", async () => {
    await buy("lifetime");
    await processCreemBillingEvent(completed("ch_1"));
    for (const plan of ["pro", "lifetime"] as const) {
      expect(await buy(plan)).toEqual({
        status: 409,
        code: "ALREADY_LIFETIME",
      });
    }
  });

  it("is cleaned up by a replay of its event", async () => {
    await buy("lifetime");
    const event = completed("ch_1");
    await processCreemBillingEvent(event);
    leftBehind("ch_1");
    expect(await processCreemBillingEvent(event)).toMatchObject({
      reason: "replayed_event",
    });
    expect(ids()).toEqual([]);
  });

  it("is forgotten when the event is only stale", async () => {
    await buy("pro");
    const event = completed("ch_1", "sub_1");
    await canceled("sub_1");
    db.cursors.sub_1 = { lastEventAt: new Date(event.createdAt + 60_000) };
    expect(await processCreemBillingEvent(event)).toMatchObject({
      reason: "stale_event",
    });
    expect(ids()).toEqual([]);
  });

  it("is forgotten when the account already has Lifetime", async () => {
    await buy("lifetime");
    await processCreemBillingEvent(completed("ch_1"));
    leftBehind("ch_1");
    const again = { ...completed("ch_1"), id: "evt_resent" };
    expect(await processCreemBillingEvent(again)).toMatchObject({
      reason: "lifetime_preserved",
    });
    expect(ids()).toEqual([]);
  });
});

describe("a refund or dispute gives the account its checkout back", () => {
  it("after a granted Lifetime that left a row behind", async () => {
    await buy("lifetime");
    await processCreemBillingEvent(completed("ch_1"));
    leftBehind("ch_1");
    await refund({ checkout: { id: "ch_1" } });
    expect(db.sub.plan).toBe("FREE");
    expect(await buy("lifetime")).toMatchObject(OPEN);
  });

  it("after a granted Pro", async () => {
    await buy("pro");
    await processCreemBillingEvent(completed("ch_1", "sub_1"));
    await refund({ subscription: "sub_1", checkout: "ch_1" });
    expect(await buy("pro")).toMatchObject(OPEN);
  });

  it.each(["pro", "lifetime"] as const)(
    "after a %s payment that was never granted",
    async (plan) => {
      await buy(plan);
      completed("ch_1", plan === "pro" ? "sub_1" : undefined); // no webhook
      expect(await buy(plan)).toEqual(PAID);
      expect(await refund({ checkout: { id: "ch_1" } })).toMatchObject({
        outcome: "missing_subscription",
      });
      expect(await buy(plan)).toMatchObject(OPEN);
    }
  );

  it("after the refused second of two Pro payments", async () => {
    await buy("pro");
    await buy("pro");
    await processCreemBillingEvent(completed("ch_1", "sub_1"));
    expect(
      await processCreemBillingEvent(completed("ch_2", "sub_2"))
    ).toMatchObject({ reason: "subscription_identity_mismatch" });
    await canceled("sub_1");
    expect(await buy("pro")).toEqual(PAID);

    await refund({ subscription: { id: "sub_2" }, checkout: { id: "ch_2" } });
    expect(await buy("pro")).toMatchObject(OPEN);
  });

  it("after a chargeback", async () => {
    await buy("pro");
    completed("ch_1", "sub_1");
    await processCreemRevocationEvent({
      id: "dsp_1",
      createdAt: (t += 1000),
      eventType: "dispute.created",
      object: {
        customer: "cust_1",
        subscription: "sub_1",
        checkout: { id: "ch_1" },
        amount: 100,
      },
    });
    expect(await buy("pro")).toMatchObject(OPEN);
  });

  it("after a full refund in another currency than the price", async () => {
    await buy("pro");
    completed("ch_1", "sub_1");
    await refund({
      checkout: { id: "ch_1" },
      refund_amount: 5100,
      refund_currency: "CHF",
      transaction: { amount_paid: 5100, currency: "CHF" },
      order: { amount: 5900, currency: "USD" },
    });
    expect(await buy("pro")).toMatchObject(OPEN);
  });

  it("but not after a partial refund of a payment never granted", async () => {
    await buy("pro");
    completed("ch_1", "sub_1");
    await refund({ checkout: { id: "ch_1" }, refund_amount: 40 });
    expect(await buy("pro")).toEqual(PAID);
  });
});

describe("a payment still processing", () => {
  it("goes back to the same checkout for the same product", async () => {
    await buy("pro");
    Object.assign(atCreem.get("ch_1"), {
      status: "processing",
      product: "prod_pm",
    });
    expect(await buy("pro")).toEqual({ status: 200, code: undefined });
    expect(ids()).toEqual(["ch_1"]);
  });

  it("sells nothing for another product", async () => {
    await buy("pro");
    Object.assign(atCreem.get("ch_1"), {
      status: "processing",
      product: { id: "prod_pm" },
    });
    expect(await buy("lifetime")).toEqual({
      status: 409,
      code: "PAYMENT_PROCESSING",
    });
    expect(db.hold).toBeNull();
    expect(ids()).toEqual(["ch_1"]);
  });
});

describe("a Pro payment on a Lifetime account", () => {
  const alerts = raiseOperationsAlert as jest.Mock;
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(() => alerts.mockClear());

  it("is reported once: nothing was granted and it renews", async () => {
    await buy("pro");
    await buy("lifetime");
    await processCreemBillingEvent(completed("ch_2"));
    const second = completed("ch_1", "sub_1");

    expect(await processCreemBillingEvent(second)).toMatchObject({
      reason: "lifetime_preserved",
    });
    await processCreemBillingEvent(second);
    await flush();

    expect(alerts).toHaveBeenCalledTimes(1);
    expect(alerts).toHaveBeenCalledWith(
      expect.any(String),
      "critical",
      "Paid for Pro on a Lifetime account, and it renews. Account u1, Creem checkout ch_1.",
      {
        fallbackTo: "hello@needt.app",
        requireDelivery: true,
        payment: "pro-on-lifetime",
      }
    );
  });

  it("stays quiet for the Pro that the Lifetime replaced", async () => {
    await buy("pro");
    const first = completed("ch_1", "sub_1");
    await processCreemBillingEvent(first);
    await buy("lifetime");
    await processCreemBillingEvent(completed("ch_2"));

    await canceled("sub_1");
    await processCreemBillingEvent({ ...first, id: "evt_resent" });
    await flush();

    expect(alerts).not.toHaveBeenCalled();
  });
});
