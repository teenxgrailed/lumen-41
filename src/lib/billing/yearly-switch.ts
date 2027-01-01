import type {
  BillingProvider,
  SubscriptionPlan,
  SubscriptionStatus,
} from "@prisma/client";

import { newDate } from "@/lib/date-utils";

/**
 * What a monthly Pro subscriber can do about yearly:
 * `offer` - switch now, in the Creem portal;
 * `past_due` - pay the failed charge first;
 * `cancelled` - set to end but still running: resume it first;
 * `ended` - already cancelled at Creem, paid time left: choose again later.
 */
export type YearlySwitch = "offer" | "past_due" | "cancelled" | "ended";

type SwitchSubscription = {
  plan: SubscriptionPlan;
  status: SubscriptionStatus;
  interval: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  creemCustomerId: string | null;
  creemSubscriptionId: string | null;
  provider: BillingProvider | null;
  appleConflictSince: Date | null;
  discountApplied: boolean;
};

/**
 * Null means show nothing: the switch is off, the plan carries a discount (the
 * copy quotes list prices), or the row is not a monthly Pro that Creem bills
 * (Free, Needt's own trial, yearly, Lifetime, App Store, a manual grant, or an
 * account the App Store is still billing as well).
 *
 * A Creem trial looks like a running plan here (`ACTIVE`); the caller has to
 * rule it out from the webhook history.
 */
export function yearlySwitchState(
  subscription: SwitchSubscription | null,
  enabled: boolean,
  now: Date = newDate()
): YearlySwitch | null {
  if (!enabled || !subscription) return null;
  if (
    subscription.plan !== "PRO" ||
    subscription.interval !== "month" ||
    subscription.discountApplied ||
    subscription.provider === "APPLE" ||
    subscription.appleConflictSince ||
    !subscription.creemCustomerId ||
    !subscription.creemSubscriptionId
  ) {
    return null;
  }
  const paidTimeLeft = Boolean(
    subscription.currentPeriodEnd && subscription.currentPeriodEnd > now
  );
  switch (subscription.status) {
    case "PAST_DUE":
    case "PAYMENT_FAILED":
      return "past_due";
    case "CANCELED":
      return paidTimeLeft ? "ended" : null;
    case "ACTIVE":
      return subscription.cancelAtPeriodEnd ? "cancelled" : "offer";
    default:
      return null;
  }
}
