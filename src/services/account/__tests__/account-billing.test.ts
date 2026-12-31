import { SubscriptionPlan, SubscriptionStatus } from "@prisma/client";

import { getCreemClient } from "@/lib/creem/client";
import { reportCancelNotDone } from "@/lib/creem/payment-alerts";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { enqueueBillingCancel } from "@/lib/queue/enqueue";

import {
  cancelRecurringBillingForDeletion,
  retryBillingCancel,
} from "../account-billing";

jest.mock("@/lib/queue/enqueue", () => ({
  enqueueBillingCancel: jest.fn(async () => ({ id: "job" })),
}));
jest.mock("@/lib/creem/payment-alerts", () => ({
  reportCancelNotDone: jest.fn(),
}));
jest.mock("@/lib/creem/client", () => ({ getCreemClient: jest.fn() }));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    subscription: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
  },
}));

describe("account deletion billing", () => {
  const cancel = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getCreemClient).mockReturnValue({
      subscriptions: { cancel },
    } as never);
    jest.mocked(prisma.subscription.updateMany).mockResolvedValue({ count: 1 });
  });

  it("cancels recurring Creem billing before local account erasure", async () => {
    jest.mocked(prisma.subscription.findUnique).mockResolvedValue({
      creemSubscriptionId: "sub_delete",
      plan: SubscriptionPlan.PRO,
      status: SubscriptionStatus.ACTIVE,
    } as never);
    cancel.mockResolvedValue({});

    await cancelRecurringBillingForDeletion("user-1");

    expect(cancel).toHaveBeenCalledWith("sub_delete", { mode: "immediate" });
    expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1", creemSubscriptionId: "sub_delete" },
      data: {
        status: SubscriptionStatus.CANCELED,
        cancelAtPeriodEnd: false,
      },
    });
  });

  it("never sends an App Store subscription to Creem", async () => {
    // A row that once had a Creem subscription and is now sold by Apple.
    jest.mocked(prisma.subscription.findUnique).mockResolvedValue({
      creemSubscriptionId: "sub_old_creem",
      plan: SubscriptionPlan.PRO,
      status: SubscriptionStatus.ACTIVE,
      provider: "APPLE",
      appleOriginalTransactionId: "2000000000000001",
    } as never);

    await cancelRecurringBillingForDeletion("user-1");

    expect(cancel).not.toHaveBeenCalled();
    expect(prisma.subscription.updateMany).not.toHaveBeenCalled();
    // Recorded: the buyer cancels it in iOS Settings.
    expect(logger.info).toHaveBeenCalledWith(
      "Account deletion left an App Store subscription to the buyer",
      { userId: "user-1", appleOriginalTransactionId: "2000000000000001" },
      "AccountBilling"
    );
  });

  it("finishes the Creem cancel an Apple takeover left pending", async () => {
    jest.mocked(prisma.subscription.findUnique).mockResolvedValue({
      creemSubscriptionId: "sub_dunning",
      plan: SubscriptionPlan.PRO,
      status: SubscriptionStatus.ACTIVE,
      provider: "APPLE",
      appleOriginalTransactionId: "2000000000000001",
      pendingCreemCancelId: "sub_dunning",
    } as never);
    cancel.mockResolvedValue({});

    await cancelRecurringBillingForDeletion("user-1");

    expect(cancel).toHaveBeenCalledWith("sub_dunning", { mode: "immediate" });
  });

  it("finishes the pending Pro cancel when a Lifetime purchase left it behind", async () => {
    jest.mocked(prisma.subscription.findUnique).mockResolvedValue({
      creemSubscriptionId: null,
      plan: SubscriptionPlan.LIFETIME,
      status: SubscriptionStatus.ACTIVE,
      provider: "CREEM",
      appleOriginalTransactionId: null,
      pendingCreemCancelId: "sub_old_pro",
    } as never);
    cancel.mockResolvedValue({});

    await cancelRecurringBillingForDeletion("user-1");

    expect(cancel).toHaveBeenCalledWith("sub_old_pro", { mode: "immediate" });
  });

  it("does not call Creem for free or lifetime accounts", async () => {
    jest.mocked(prisma.subscription.findUnique).mockResolvedValue({
      creemSubscriptionId: null,
      plan: SubscriptionPlan.LIFETIME,
      status: SubscriptionStatus.ACTIVE,
    } as never);

    await cancelRecurringBillingForDeletion("user-1");

    expect(cancel).not.toHaveBeenCalled();
  });

  describe("provider errors", () => {
    beforeEach(() => {
      jest.mocked(prisma.subscription.findUnique).mockResolvedValue({
        creemSubscriptionId: "sub_gone",
        plan: SubscriptionPlan.PRO,
        status: SubscriptionStatus.ACTIVE,
      } as never);
    });

    it("treats a 404 from Creem as cancelled", async () => {
      cancel.mockRejectedValue({ statusCode: 404, body: "not found" });
      await expect(
        cancelRecurringBillingForDeletion("user-1")
      ).resolves.toBeUndefined();
      expect(prisma.subscription.updateMany).toHaveBeenCalled();
    });

    it("treats an already-cancelled subscription as cancelled", async () => {
      cancel.mockRejectedValue({
        statusCode: 400,
        body: '{"message":"Subscription is already canceled"}',
      });
      await expect(
        cancelRecurringBillingForDeletion("user-1")
      ).resolves.toBeUndefined();
    });

    it("leaves a cancel Creem did not confirm to the worker", async () => {
      cancel.mockRejectedValue({ statusCode: 500, body: "boom" });
      await cancelRecurringBillingForDeletion("user-1");
      expect(enqueueBillingCancel).toHaveBeenCalledWith("sub_gone");
      expect(reportCancelNotDone).not.toHaveBeenCalled();
      expect(prisma.subscription.updateMany).not.toHaveBeenCalled();
    });

    it("tells the owner when the worker cannot take it either", async () => {
      cancel.mockRejectedValue({ statusCode: 500, body: "boom" });
      for (const answer of [
        () => Promise.resolve(null),
        () => Promise.reject(new Error("redis down")),
      ]) {
        jest.mocked(reportCancelNotDone).mockClear();
        jest.mocked(enqueueBillingCancel).mockImplementationOnce(answer);
        await cancelRecurringBillingForDeletion("user-1");
        expect(reportCancelNotDone).toHaveBeenCalledWith("sub_gone");
      }
    });

    it("does not wait for a queue that never answers", async () => {
      jest.useFakeTimers();
      try {
        cancel.mockRejectedValue({ statusCode: 500, body: "boom" });
        jest
          .mocked(enqueueBillingCancel)
          .mockImplementationOnce(() => new Promise(() => undefined));
        const done = cancelRecurringBillingForDeletion("user-1");
        await jest.advanceTimersByTimeAsync(5_000);
        await done;
        expect(reportCancelNotDone).toHaveBeenCalledWith("sub_gone");
      } finally {
        jest.useRealTimers();
      }
    });

    it("tries the current subscription even when an older one fails", async () => {
      jest.mocked(prisma.subscription.findUnique).mockResolvedValue({
        creemSubscriptionId: "sub_now",
        pendingCreemCancelId: "sub_old",
        plan: SubscriptionPlan.PRO,
        status: SubscriptionStatus.ACTIVE,
      } as never);
      cancel.mockRejectedValueOnce({ statusCode: 500, body: "boom" });
      cancel.mockResolvedValueOnce({});
      await cancelRecurringBillingForDeletion("user-1");
      expect(cancel.mock.calls.map(([id]) => id)).toEqual([
        "sub_old",
        "sub_now",
      ]);
      expect(enqueueBillingCancel).toHaveBeenCalledTimes(1);
      expect(enqueueBillingCancel).toHaveBeenCalledWith("sub_old");
    });
  });

  describe("the worker's retry", () => {
    it("is done once Creem confirms or no longer has it", async () => {
      cancel.mockResolvedValueOnce({});
      await retryBillingCancel("sub_1", 11);
      cancel.mockRejectedValueOnce({ statusCode: 404, body: "not found" });
      await retryBillingCancel("sub_1", 0);
      expect(reportCancelNotDone).not.toHaveBeenCalled();
    });

    it("fails the job for another try, and tells the owner on the last three", async () => {
      cancel.mockRejectedValue({ statusCode: 500, body: "boom" });
      await expect(retryBillingCancel("sub_1", 3)).rejects.toBeDefined();
      expect(reportCancelNotDone).not.toHaveBeenCalled();
      for (const left of [2, 1, 0]) {
        await expect(retryBillingCancel("sub_1", left)).rejects.toBeDefined();
      }
      expect(reportCancelNotDone).toHaveBeenCalledTimes(3);
      expect(reportCancelNotDone).toHaveBeenCalledWith("sub_1");
    });
  });
});
