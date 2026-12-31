import { sweepPaidCheckouts } from "@/lib/creem/checkout-sweep";
import { getCreemClient } from "@/lib/creem/client";
import {
  reportPaidNotGranted,
  reportWebhookMissed,
} from "@/lib/creem/payment-alerts";
import { processCreemBillingEvent } from "@/lib/creem/webhook-processor";
import { newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";
import { sendUmamiPurchase } from "@/lib/umami-server";

jest.mock("@/lib/creem/client", () => ({ getCreemClient: jest.fn() }));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));
jest.mock("@/lib/creem/payment-alerts", () => ({
  reportCheckoutUnchecked: jest.fn(),
  reportPaidNotGranted: jest.fn(),
  reportProOnLifetime: jest.fn(),
  reportWebhookMissed: jest.fn(),
}));
jest.mock("@/lib/umami-server", () => ({
  ...jest.requireActual("@/lib/umami-server"),
  sendUmamiPurchase: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({ prisma: {} }));

type Row = Record<string, unknown>;

/** Just enough of the billing tables, kept in memory, for the real processor. */
function installDatabase() {
  const db = {
    subscription: null as Row | null,
    cursors: new Map<string, Row>(),
    receipts: new Map<string, Row>(),
    attempts: new Map<string, Row>(),
  };
  const cursorKey = (where: Row) =>
    (where.userId_creemSubscriptionId as Row).creemSubscriptionId as string;
  const tables = {
    subscription: {
      findFirst: async () => db.subscription,
      findUnique: async () => db.subscription,
      upsert: async ({ create, update }: { create: Row; update: Row }) =>
        (db.subscription = db.subscription
          ? { ...db.subscription, ...update }
          : create),
    },
    creemSubscriptionCursor: {
      findUnique: async ({ where }: { where: Row }) =>
        db.cursors.get(cursorKey(where)) ?? null,
      upsert: async ({ where, create }: { where: Row; create: Row }) =>
        db.cursors.set(cursorKey(where), create),
    },
    creemWebhookEvent: {
      createMany: async ({ data }: { data: Row[] }) => {
        if (db.receipts.has(data[0].id as string)) return { count: 0 };
        db.receipts.set(data[0].id as string, data[0]);
        return { count: 1 };
      },
      findUnique: async ({ where }: { where: Row }) =>
        db.receipts.get(where.id as string) ?? null,
    },
    creemCheckoutAttempt: {
      findMany: async () => [...db.attempts.values()],
      findUnique: async ({ where }: { where: Row }) =>
        db.attempts.get(where.creemCheckoutId as string) ?? null,
      deleteMany: async ({ where }: { where: Row }) => ({
        count: Number(db.attempts.delete(where.creemCheckoutId as string)),
      }),
    },
    user: { findUnique: async () => ({ id: "user_1" }) },
  };
  Object.assign(prisma, tables, {
    $transaction: async (run: (tx: unknown) => unknown) => run(tables),
  });
  db.attempts.set("ch_1", { creemCheckoutId: "ch_1", userId: "user_1" });
  return db;
}

const checkout = {
  id: "ch_1",
  status: "completed",
  product: "prod_month",
  customer: "cust_1",
  subscription: "sub_1",
  metadata: { referenceId: "user_1" },
};
const periodEnd = new Date("2027-02-01T00:00:00Z");

const webhook = (id: string, createdAt: number) =>
  processCreemBillingEvent({
    id,
    createdAt,
    eventType: "checkout.completed",
    object: checkout,
  });

describe("paid checkouts no webhook granted", () => {
  const retrieve = jest.fn();
  const get = jest.fn();
  let db: ReturnType<typeof installDatabase>;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.CREEM_PRODUCT_PRO_MONTHLY = "prod_month";
    process.env.CREEM_PRODUCT_PRO_YEARLY = "prod_year";
    process.env.CREEM_PRODUCT_LIFETIME = "prod_life";
    jest.mocked(getCreemClient).mockReturnValue({
      checkouts: { retrieve },
      subscriptions: { get },
    } as never);
    retrieve.mockResolvedValue(checkout);
    get.mockResolvedValue({
      status: "active",
      currentPeriodEndDate: periodEnd,
    });
    db = installDatabase();
  });

  it("grants Pro and tells the owner the webhook is broken", async () => {
    expect(await sweepPaidCheckouts()).toBe(1);
    expect(db.subscription).toMatchObject({
      userId: "user_1",
      plan: "PRO",
      status: "ACTIVE",
      creemSubscriptionId: "sub_1",
      currentPeriodEnd: periodEnd,
    });
    expect(db.attempts.size).toBe(0);
    expect(reportWebhookMissed).toHaveBeenCalledTimes(1);
    expect(reportPaidNotGranted).not.toHaveBeenCalled();
  });

  it("grants once when the webhook lands after the sweep", async () => {
    const sentAt = newDate().getTime() - 60_000;
    await sweepPaidCheckouts();
    const before = { ...db.subscription };
    expect(await webhook("evt_1", sentAt)).toMatchObject({
      processed: false,
      reason: "stale_event",
    });
    expect(db.subscription).toEqual(before);
    expect(sendUmamiPurchase).toHaveBeenCalledTimes(1);
  });

  it("grants once when the webhook landed first, or came twice", async () => {
    const sentAt = newDate().getTime() - 60_000;
    expect(await webhook("evt_1", sentAt)).toMatchObject({ processed: true });
    expect(await webhook("evt_1", sentAt)).toMatchObject({
      processed: false,
      reason: "replayed_event",
    });
    db.attempts.set("ch_1", { creemCheckoutId: "ch_1", userId: "user_1" });
    expect(await sweepPaidCheckouts()).toBe(0);
    expect(db.attempts.size).toBe(0);
    expect(sendUmamiPurchase).toHaveBeenCalledTimes(1);
    expect(reportPaidNotGranted).not.toHaveBeenCalled();
  });

  it("grants nothing for a subscription that has ended, and says so", async () => {
    get.mockResolvedValue({
      status: "canceled",
      lastTransaction: { status: "paid" },
    });
    expect(await sweepPaidCheckouts()).toBe(0);
    expect(db.subscription).toBeNull();
    expect(reportPaidNotGranted).toHaveBeenCalledWith({
      checkoutId: "ch_1",
      accountId: "user_1",
    });
  });

  it.each([
    ["refunded", { status: "active", lastTransaction: { status: "refunded" } }],
    [
      "charged back",
      { status: "active", last_transaction: { status: "charged_back" } },
    ],
    ["a trial that ended unpaid", { status: "canceled" }],
  ])("grants nothing and forgets it when it was %s", async (_name, answer) => {
    get.mockResolvedValue(answer);
    expect(await sweepPaidCheckouts()).toBe(0);
    expect(db.subscription).toBeNull();
    expect(db.attempts.size).toBe(0);
    expect(reportPaidNotGranted).not.toHaveBeenCalled();
  });

  it("tells the owner when a paid checkout cannot be granted at all", async () => {
    get.mockRejectedValue({ statusCode: 500 });
    expect(await sweepPaidCheckouts()).toBe(0);
    expect(reportPaidNotGranted).toHaveBeenCalledTimes(1);
    expect(db.attempts.size).toBe(1);
  });

  it("reads a subscription the SDK does not recognise", async () => {
    get.mockRejectedValue({
      statusCode: 200,
      rawValue: {
        status: "active",
        current_period_end_date: periodEnd.toISOString(),
      },
    });
    expect(await sweepPaidCheckouts()).toBe(1);
    expect(db.subscription).toMatchObject({
      plan: "PRO",
      currentPeriodEnd: periodEnd,
    });
  });

  it("tries a refused grant again the next day", async () => {
    db.subscription = {
      userId: "user_1",
      plan: "PRO",
      status: "ACTIVE",
      creemSubscriptionId: "sub_old",
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    };
    jest.useFakeTimers({ now: new Date("2027-01-10T12:00:00Z") });
    try {
      expect(await sweepPaidCheckouts()).toBe(0);
      expect(db.subscription.creemSubscriptionId).toBe("sub_old");
      expect(reportPaidNotGranted).toHaveBeenCalled();
      db.cursors.set("sub_old", { restrictionLevel: 5, lastEventAt: null });
      jest.setSystemTime(new Date("2027-01-11T12:00:00Z"));
      expect(await sweepPaidCheckouts()).toBe(1);
      expect(db.subscription.creemSubscriptionId).toBe("sub_1");
    } finally {
      jest.useRealTimers();
    }
  });

  it("leaves an unpaid checkout alone and forgets an expired one", async () => {
    retrieve.mockResolvedValue({ ...checkout, status: "pending" });
    expect(await sweepPaidCheckouts()).toBe(0);
    expect(db.attempts.size).toBe(1);
    retrieve.mockResolvedValue({ ...checkout, status: "expired" });
    expect(await sweepPaidCheckouts()).toBe(0);
    expect(db.attempts.size).toBe(0);
    expect(db.subscription).toBeNull();
  });

  it("goes on to the next checkout when Creem cannot answer for one", async () => {
    db.attempts.clear();
    db.attempts.set("ch_0", { creemCheckoutId: "ch_0", userId: "user_1" });
    db.attempts.set("ch_1", { creemCheckoutId: "ch_1", userId: "user_1" });
    retrieve.mockRejectedValueOnce({ statusCode: 500 });
    expect(await sweepPaidCheckouts()).toBe(1);
    expect([...db.attempts.keys()]).toEqual(["ch_0"]);
  });
});
