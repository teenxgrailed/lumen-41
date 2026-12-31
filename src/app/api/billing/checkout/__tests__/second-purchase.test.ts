/**
 * Browser Back after paying lands on the card step again, before the Creem
 * webhook has granted the plan. The account still reads as unpaid, so only
 * Creem can say whether the earlier checkout was paid.
 */
import { NextRequest } from "next/server";

import { POST } from "@/app/api/billing/checkout/route";

import { getCreemClient } from "@/lib/creem/client";
import { reserveLifetimeCheckout } from "@/lib/creem/lifetime-cap";
import {
  reportCheckoutUnchecked,
  reportPaidNotGranted,
} from "@/lib/creem/payment-alerts";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/auth/api-auth", () => ({
  authenticateRequest: jest.fn().mockResolvedValue({ userId: "user_1" }),
}));
jest.mock("@/lib/creem/client", () => ({ getCreemClient: jest.fn() }));
jest.mock("@/lib/creem/config", () => ({
  getCreemProductId: jest.fn().mockReturnValue("prod_1"),
  getStudentDiscountCode: jest.fn().mockReturnValue(null),
  isCreemConfigured: jest.fn().mockReturnValue(true),
}));
jest.mock("@/lib/creem/lifetime-cap", () => ({
  attachLifetimeCheckout: jest.fn(),
  reserveLifetimeCheckout: jest.fn(),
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

jest.mock("@/lib/creem/payment-alerts", () => ({
  reportPaidNotGranted: jest.fn(),
  reportCheckoutUnchecked: jest.fn(),
}));
jest.mock("@/services/operations/alerts", () => ({
  raiseOperationsAlert: jest.fn().mockResolvedValue(true),
}));

type Attempt = {
  creemCheckoutId: string;
  userId: string;
  checkoutUrl: string;
  createdAt: Date;
};

/* The one table the guard writes, kept in memory. */
const attempts: Attempt[] = [];
jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: jest.fn(), update: jest.fn() },
    subscription: { findUnique: jest.fn() },
    creemSubscriptionCursor: { findUnique: jest.fn() },
    creemCheckoutAttempt: {
      findMany: jest.fn(async ({ where, take }) =>
        attempts
          .filter((a) => a.userId === where.userId)
          .reverse()
          .slice(0, take)
      ),
      upsert: jest.fn(async ({ create }) => {
        attempts.push({ ...create, createdAt: new Date() });
      }),
      deleteMany: jest.fn(async ({ where }) => {
        const at = attempts.findIndex(
          (a) => a.creemCheckoutId === where.creemCheckoutId
        );
        if (at >= 0) attempts.splice(at, 1);
      }),
    },
  },
}));

/** What Creem answers about each checkout, by id. */
const atCreem = new Map<string, { status: string; subscription?: unknown }>();
const create = jest.fn();
const retrieve = jest.fn();

function buy(plan: "pro" | "lifetime" = "pro") {
  return POST(
    new NextRequest("http://localhost/api/billing/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        plan,
        ...(plan === "pro" ? { interval: "month" } : {}),
        from: "onboarding",
        withdrawalWaiver: true,
      }),
    })
  );
}

function creemSays(id: string, status: string, subscription?: unknown) {
  atCreem.set(id, { status, subscription });
}

beforeEach(() => {
  jest.clearAllMocks();
  attempts.length = 0;
  atCreem.clear();
  let n = 0;
  create.mockImplementation(async () => {
    n += 1;
    creemSays(`ch_${n}`, "pending");
    return { id: `ch_${n}`, checkoutUrl: `https://creem.test/ch_${n}` };
  });
  retrieve.mockImplementation(async (id: string) => ({
    id,
    product: "prod_1",
    ...atCreem.get(id),
  }));
  (getCreemClient as jest.Mock).mockReturnValue({
    checkouts: { create, retrieve },
  });
  (prisma.user.findUnique as jest.Mock).mockResolvedValue({
    email: "buyer@example.test",
    emailVerified: new Date("2026-09-01T00:00:00.000Z"),
    name: "Buyer",
  });
  /* The webhook has not landed: nothing says this account paid. */
  (prisma.subscription.findUnique as jest.Mock).mockResolvedValue(null);
  (prisma.creemSubscriptionCursor.findUnique as jest.Mock).mockResolvedValue(
    null
  );
});

describe("a second purchase before the webhook lands", () => {
  it("is refused when Creem says the earlier checkout completed", async () => {
    await buy();
    creemSays("ch_1", "completed", "sub_1");

    const response = await buy();

    expect(response!.status).toBe(409);
    expect(await response!.json()).toEqual({
      error:
        "Your payment went through. Your plan will show up shortly. If it doesn't, write to hello@needt.app.",
      code: "PAYMENT_RECEIVED",
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(prisma.user.update).toHaveBeenCalledTimes(1);
  });

  it("is refused for a Lifetime after a paid Pro checkout", async () => {
    await buy();
    creemSays("ch_1", "completed", { id: "sub_1" });

    const response = await buy("lifetime");

    expect(response!.status).toBe(409);
    expect(reserveLifetimeCheckout).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("is refused for Pro after a paid Lifetime checkout", async () => {
    (reserveLifetimeCheckout as jest.Mock).mockResolvedValue({
      outcome: "reserved",
      reservation: { id: "hold_1", requestId: "req_1", checkoutUrl: null },
    });
    await buy("lifetime");
    creemSays("ch_1", "completed");

    const response = await buy("pro");

    expect(response!.status).toBe(409);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("remembers a Lifetime checkout it hands out again", async () => {
    (reserveLifetimeCheckout as jest.Mock).mockResolvedValue({
      outcome: "reserved",
      reservation: {
        id: "hold_1",
        requestId: "req_1",
        creemCheckoutId: "ch_worker",
        checkoutUrl: "https://creem.test/ch_worker",
      },
    });
    await buy("lifetime");
    creemSays("ch_worker", "completed");

    expect((await buy("pro"))!.status).toBe(409);
    expect(create).not.toHaveBeenCalled();
  });

  it("sends a payment still processing back to the same checkout", async () => {
    await buy();
    creemSays("ch_1", "processing");

    const response = await buy();

    expect(response!.status).toBe(200);
    expect(await response!.json()).toEqual({
      url: "https://creem.test/ch_1",
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("finds a paid checkout behind a newer unpaid one", async () => {
    await buy();
    await buy();
    creemSays("ch_1", "completed", "sub_1");

    const response = await buy();

    expect(response!.status).toBe(409);
    expect(create).toHaveBeenCalledTimes(2);
  });
});

describe("trying again after not paying", () => {
  it("opens a new checkout at once after a closed one", async () => {
    await buy();

    const response = await buy();

    expect(response!.status).toBe(200);
    expect(await response!.json()).toEqual({
      url: "https://creem.test/ch_2",
    });
    expect(retrieve).toHaveBeenCalledWith("ch_1", { timeoutMs: 8_000 });
  });

  it("opens a new checkout after an expired one and forgets it", async () => {
    await buy();
    creemSays("ch_1", "expired");

    expect((await buy())!.status).toBe(200);
    expect(attempts.map((a) => a.creemCheckoutId)).toEqual(["ch_2"]);
  });

  it("lets a granted, then canceled, subscriber buy again", async () => {
    await buy();
    creemSays("ch_1", "completed", "sub_1");
    /* The webhook applied it (the cursor), and Pro was canceled since. */
    (prisma.creemSubscriptionCursor.findUnique as jest.Mock).mockResolvedValue({
      restrictionLevel: 4,
    });
    (prisma.subscription.findUnique as jest.Mock).mockResolvedValue({
      plan: "PRO",
      status: "CANCELED",
    });

    expect((await buy())!.status).toBe(200);
    expect(create).toHaveBeenCalledTimes(2);
    expect(prisma.creemSubscriptionCursor.findUnique).toHaveBeenCalledWith({
      where: {
        userId_creemSubscriptionId: {
          userId: "user_1",
          creemSubscriptionId: "sub_1",
        },
      },
    });
  });

  it("does not stay stuck on a checkout Creem no longer knows", async () => {
    await buy();
    retrieve.mockRejectedValue(
      Object.assign(new Error("Not found"), { statusCode: 404 })
    );

    expect((await buy())!.status).toBe(200);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("does not stay stuck on a checkout id Creem rejects", async () => {
    await buy();
    retrieve.mockRejectedValue(
      Object.assign(new Error("Bad request"), { statusCode: 400 })
    );

    expect((await buy())!.status).toBe(200);
    expect(attempts.map((a) => a.creemCheckoutId)).toEqual(["ch_2"]);
  });
});

/* What the SDK throws when Creem answers with a shape it does not know. */
const unparsed = (rawValue: unknown) =>
  Object.assign(new Error("Response validation failed"), {
    statusCode: 200,
    rawValue,
  });

describe("a checkout Creem cannot report", () => {
  it.each([
    ["is down", { statusCode: 503 }],
    ["times out", {}],
  ])("sells nothing while Creem %s, and says where to write", async (_, e) => {
    await buy();
    retrieve.mockRejectedValue(Object.assign(new Error("no answer"), e));

    const response = await buy();

    expect(response!.status).toBe(502);
    expect(await response!.json()).toEqual({
      error:
        "We couldn't check your last checkout. Try again, or write to hello@needt.app.",
      code: "CHECKOUT_UNCHECKED",
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(reportCheckoutUnchecked).toHaveBeenCalledWith({
      accountId: "user_1",
      checkoutId: "ch_1",
    });
  });

  it("reads the status from an answer the SDK could not parse", async () => {
    await buy();
    retrieve.mockRejectedValue(
      unparsed({ status: "pending", product: "prod_1" })
    );

    expect((await buy())!.status).toBe(200);
  });

  it("refuses on a completed answer the SDK could not parse", async () => {
    await buy();
    retrieve.mockRejectedValue(
      unparsed({ status: "completed", subscription: "sub_1" })
    );

    expect((await (await buy())!.json()).code).toBe("PAYMENT_RECEIVED");
  });

  it("does not hide a paid checkout behind one that errors", async () => {
    await buy();
    await buy();
    retrieve.mockImplementation(async (id: string) => {
      if (id === "ch_2") throw new Error("no answer");
      return { id, status: "completed", subscription: "sub_1" };
    });

    expect((await (await buy())!.json()).code).toBe("PAYMENT_RECEIVED");
  });
});

describe("which checkouts are asked about", () => {
  const row = (creemCheckoutId: string, userId: string): Attempt => ({
    creemCheckoutId,
    userId,
    checkoutUrl: `https://creem.test/${creemCheckoutId}`,
    createdAt: new Date(),
  });

  it("only this account's", async () => {
    attempts.push(row("ch_other", "user_2"));
    creemSays("ch_other", "completed", "sub_9");

    expect((await buy())!.status).toBe(200);
    expect(retrieve).not.toHaveBeenCalled();
  });

  it("all of them: an old paid one is found behind many unpaid", async () => {
    attempts.push(row("ch_old", "user_1"));
    creemSays("ch_old", "completed", "sub_9");
    for (let i = 0; i < 40; i += 1) {
      attempts.push(row(`ch_open_${i}`, "user_1"));
      creemSays(`ch_open_${i}`, "pending");
    }

    expect((await buy())!.status).toBe(409);
    expect(retrieve).toHaveBeenCalledTimes(41);
  });
});

it("gives up on creating a checkout Creem does not answer", async () => {
  await buy();
  expect(create).toHaveBeenCalledWith(expect.any(Object), {
    timeoutMs: 15_000,
  });
});

describe("telling the owner about a payment that granted nothing", () => {
  async function paidSince(minutes: number) {
    await buy();
    creemSays("ch_1", "completed", "sub_1");
    attempts[0].createdAt = new Date(Date.now() - minutes * 60_000);
    await buy();
  }

  it("waits for the webhook first", async () => {
    await paidSince(2);
    expect(reportPaidNotGranted).not.toHaveBeenCalled();
  });

  it("reports one that is still not granted after ten minutes", async () => {
    await paidSince(11);
    expect(reportPaidNotGranted).toHaveBeenCalledWith({
      checkoutId: "ch_1",
      accountId: "user_1",
    });
  });
});
