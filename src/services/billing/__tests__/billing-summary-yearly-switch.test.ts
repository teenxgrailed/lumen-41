/**
 * The gate on "Switch to yearly" in `GET /api/billing`: the flags, a discount
 * or student price (the copy quotes list prices) and a Creem trial.
 */
import { isCreemConfigured } from "@/lib/creem/config";
import { isFeatureEnabled } from "@/lib/feature-flags";
import {
  BILLING_CHECKOUT,
  BILLING_PLAN_SWITCH,
} from "@/lib/feature-flags-keys";
import { prisma } from "@/lib/prisma";
import { studentSummary } from "@/lib/students/student-service";

import { getBillingSummary } from "../billing-summary";

jest.mock("@/services/ai/usage", () => ({
  getHostedAiUsage: jest.fn().mockResolvedValue({}),
  publicHostedAiUsage: jest.fn().mockReturnValue({}),
}));
jest.mock("@/lib/creem/config", () => ({
  ...jest.requireActual("@/lib/creem/config"),
  isCreemConfigured: jest.fn(),
}));
jest.mock("@/lib/creem/lifetime-cap", () => ({
  lifetimeAvailability: jest
    .fn()
    .mockResolvedValue({ available: true, left: 1 }),
}));
jest.mock("@/lib/entitlements", () => ({
  canAddCalendar: jest.fn(),
  canAddMailbox: jest.fn(),
  canAutoScheduleMore: jest.fn(),
  canCreateBoard: jest.fn(),
  canUseAiAgent: jest.fn(),
  canViewFocusStats: jest.fn(),
  getPlan: jest.fn().mockResolvedValue("PRO"),
}));
jest.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: jest.fn() }));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));
jest.mock("@/lib/students/student-service", () => ({
  studentSummary: jest.fn(),
}));
jest.mock("@/lib/trials/trial-service", () => ({
  isTrialAvailable: jest.fn().mockResolvedValue(false),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    subscription: { findUnique: jest.fn() },
    trialGrant: { findUnique: jest.fn() },
    user: { findUnique: jest.fn() },
    creemWebhookEvent: { findFirst: jest.fn() },
  },
}));

const row = {
  plan: "PRO",
  status: "ACTIVE",
  interval: "month",
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  creemCustomerId: "cust_1",
  creemSubscriptionId: "sub_1",
  creemProductId: "prod_month",
  provider: "CREEM",
  appleConflictSince: null,
  discountApplied: false,
};

const findRow = prisma.subscription.findUnique as jest.Mock;
const findEvent = prisma.creemWebhookEvent.findFirst as jest.Mock;
let flags: Record<string, boolean>;

beforeEach(() => {
  flags = { [BILLING_CHECKOUT]: true, [BILLING_PLAN_SWITCH]: true };
  (isFeatureEnabled as jest.Mock).mockImplementation(async (key: string) =>
    Boolean(flags[key])
  );
  (isCreemConfigured as jest.Mock).mockReturnValue(true);
  (studentSummary as jest.Mock).mockResolvedValue({ priceApplies: false });
  findRow.mockResolvedValue({ ...row });
  findEvent.mockReset().mockResolvedValue({ eventType: "subscription.paid" });
});

const offered = async () => (await getBillingSummary("user_1")).yearlySwitch;

it("offers the switch to a paying monthly Pro", async () => {
  await expect(offered()).resolves.toBe("offer");
});

it("offers it when Creem reported no trial and no charge yet", async () => {
  findEvent.mockResolvedValue(null);
  await expect(offered()).resolves.toBe("offer");
});

it.each([BILLING_CHECKOUT, BILLING_PLAN_SWITCH])(
  "shows nothing while %s is off",
  async (key) => {
    flags[key] = false;
    await expect(offered()).resolves.toBeNull();
    expect(findEvent).not.toHaveBeenCalled();
  }
);

it("shows nothing without Creem keys", async () => {
  (isCreemConfigured as jest.Mock).mockReturnValue(false);
  await expect(offered()).resolves.toBeNull();
});

it("shows nothing on a discounted subscription", async () => {
  findRow.mockResolvedValue({ ...row, discountApplied: true });
  await expect(offered()).resolves.toBeNull();
});

it("shows nothing when the student price applies to this person", async () => {
  (studentSummary as jest.Mock).mockResolvedValue({ priceApplies: true });
  await expect(offered()).resolves.toBeNull();
});

it.each([
  ["running", {}],
  ["set to cancel", { cancelAtPeriodEnd: true }],
])("shows nothing for a PRO row that is trialing, %s", async (_name, over) => {
  findRow.mockResolvedValue({ ...row, ...over });
  findEvent.mockResolvedValue({ eventType: "subscription.trialing" });
  await expect(offered()).resolves.toBeNull();
  expect(findEvent).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        userId: "user_1",
        eventType: { in: ["subscription.trialing", "subscription.paid"] },
      },
      orderBy: { eventCreatedAt: "desc" },
    })
  );
});
