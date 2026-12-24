/**
 * A monthly Pro moved to yearly at Creem keeps its subscription id and gets a
 * new product: the webhook processor must store the new interval, product and
 * period end, and must not let an older monthly event undo them.
 */
import type { CreemBillingEventType } from "@/lib/creem/webhook-mapping";
import { processCreemBillingEvent } from "@/lib/creem/webhook-processor";
import { newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: jest.fn(),
    subscription: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
    creemSubscriptionCursor: { findUnique: jest.fn(), upsert: jest.fn() },
    creemWebhookEvent: { createMany: jest.fn() },
    user: { findUnique: jest.fn() },
  },
}));

const SWITCHED_AT = Date.parse("2026-12-24T12:00:00.000Z");
const MONTH_END = "2027-01-10T00:00:00.000Z";
const YEAR_END = "2027-12-24T12:00:00.000Z";

let row: Record<string, unknown>;

beforeAll(() => {
  process.env.CREEM_PRODUCT_PRO_MONTHLY = "prod_month";
  process.env.CREEM_PRODUCT_PRO_YEARLY = "prod_year";
  process.env.CREEM_PRODUCT_LIFETIME = "prod_life";
});

beforeEach(() => {
  row = {
    userId: "user_1",
    plan: "PRO",
    status: "ACTIVE",
    interval: "month",
    creemProductId: "prod_month",
    creemCustomerId: "cust_1",
    creemSubscriptionId: "sub_1",
    currentPeriodEnd: newDate(MONTH_END),
    cancelAtPeriodEnd: false,
    lastCreemEventId: "evt_before",
    lastCreemEventAt: newDate(SWITCHED_AT - 86_400_000),
    provider: "CREEM",
  };
  const receipts = new Set<string>();
  let cursor: Record<string, unknown> | null = null;
  (prisma.$transaction as jest.Mock).mockImplementation(async (run) =>
    run(prisma)
  );
  (prisma.subscription.findFirst as jest.Mock).mockImplementation(
    async () => row
  );
  (prisma.subscription.findUnique as jest.Mock).mockImplementation(
    async () => row
  );
  (prisma.subscription.upsert as jest.Mock).mockImplementation(
    async ({ update }) => {
      row = { ...row, ...update };
      return row;
    }
  );
  (prisma.creemSubscriptionCursor.findUnique as jest.Mock).mockImplementation(
    async () => cursor
  );
  (prisma.creemSubscriptionCursor.upsert as jest.Mock).mockImplementation(
    async ({ create, update }) => {
      cursor = cursor ? { ...cursor, ...update } : create;
      return cursor;
    }
  );
  (prisma.creemWebhookEvent.createMany as jest.Mock).mockImplementation(
    async ({ data }) => {
      if (receipts.has(data[0].id)) return { count: 0 };
      receipts.add(data[0].id);
      return { count: 1 };
    }
  );
  (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: "user_1" });
});

function send(
  id: string,
  eventType: CreemBillingEventType,
  product: "month" | "year",
  createdAt: number,
  periodEnd: string
) {
  return processCreemBillingEvent({
    id,
    createdAt,
    eventType,
    object: {
      id: "sub_1",
      status: eventType === "subscription.past_due" ? "past_due" : "active",
      customer: { id: "cust_1" },
      product: { id: `prod_${product}`, billing_period: `every-${product}` },
      current_period_end_date: periodEnd,
    },
  });
}

const yearly = {
  plan: "PRO",
  status: "ACTIVE",
  interval: "year",
  creemProductId: "prod_year",
  creemSubscriptionId: "sub_1",
  currentPeriodEnd: newDate(YEAR_END),
};

it.each(["subscription.update", "subscription.paid"] as const)(
  "stores the yearly plan from %s",
  async (eventType) => {
    const result = await send(
      "evt_switch",
      eventType,
      "year",
      SWITCHED_AT,
      YEAR_END
    );
    expect(result.processed).toBe(true);
    expect(row).toMatchObject(yearly);
  }
);

it("takes both events of one switch and ignores a repeat", async () => {
  await send("evt_a", "subscription.paid", "year", SWITCHED_AT, YEAR_END);
  const update = await send(
    "evt_b",
    "subscription.update",
    "year",
    SWITCHED_AT,
    YEAR_END
  );
  expect(update.processed).toBe(true);
  const again = await send(
    "evt_b",
    "subscription.update",
    "year",
    SWITCHED_AT,
    YEAR_END
  );
  expect(again).toMatchObject({ processed: false, reason: "replayed_event" });
  expect(row).toMatchObject(yearly);
});

it("does not let a late monthly renewal event undo the switch", async () => {
  await send("evt_switch", "subscription.paid", "year", SWITCHED_AT, YEAR_END);
  const late = await send(
    "evt_old",
    "subscription.paid",
    "month",
    SWITCHED_AT - 3_600_000,
    MONTH_END
  );
  expect(late).toMatchObject({ processed: false, reason: "stale_event" });
  expect(row).toMatchObject(yearly);
});

it("applies a switch that arrives hours late", async () => {
  const result = await send(
    "evt_late",
    "subscription.update",
    "year",
    SWITCHED_AT,
    YEAR_END
  );
  expect(result.processed).toBe(true);
  expect(row).toMatchObject(yearly);
});

it("records a failed charge on the plan Creem reports it for", async () => {
  await send(
    "evt_fail",
    "subscription.past_due",
    "month",
    SWITCHED_AT,
    MONTH_END
  );
  expect(row).toMatchObject({
    status: "PAST_DUE",
    interval: "month",
    creemProductId: "prod_month",
    currentPeriodEnd: newDate(MONTH_END),
  });
});
