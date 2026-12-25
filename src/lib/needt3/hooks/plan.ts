"use client";

import { type QueryClient, useQuery } from "@tanstack/react-query";

import type { YearlySwitch } from "@/lib/billing/yearly-switch";
import { calendarDayDifference, newDate } from "@/lib/date-utils";
import { qk } from "@/lib/needt3/query-keys";

import { fetchJson } from "./core";

/** `GET /api/billing`, the fields the paywall and account banners read. */
export interface ApiBilling {
  configured: boolean;
  plan: string;
  isTrial: boolean;
  trialEndsAt: string | null;
  status: string;
  interval: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  canManageBilling: boolean;
  /** Who sells the plan: "creem", "apple", or null (Free or a comp). */
  source?: "creem" | "apple" | null;
  /** Set for an App Store plan: managed and cancelled in the App Store. */
  manageUrl?: string | null;
  /** A web plan was bought while an App Store subscription still renews. */
  alsoBilledBy?: { source: "apple"; manageUrl: string; since: string } | null;
  /** The running subscription carries a discount (the student price). */
  discountApplied?: boolean;
  lifetimeAvailable: boolean;
  /** Lifetime seats still open (cap minus buyers and holds); null if unknown. */
  lifetimeLeft?: number | null;
  /** The `billing_checkout` switch; absent means checkout is closed. */
  checkoutEnabled?: boolean;
  /** Free, address confirmed, and no trial yet under it: "Start trial" works. */
  trialEligible?: boolean;
  /** Monthly Pro to yearly; null or absent means nothing to offer. */
  yearlySwitch?: YearlySwitch | null;
  /** The student price (docs/students.md); absent from an older server. */
  student?: ApiStudent | null;
}

/** `GET /api/billing` → `student`. */
export interface ApiStudent {
  status: "none" | "verified" | "lapsed";
  /** The sign-in address is confirmed and at a recognised university. */
  accountEmailQualifies: boolean;
  /** Checkout applies the student price to Pro monthly and yearly. */
  priceApplies: boolean;
  email: string | null;
  source: "auto" | "manual" | null;
  percentOff: number;
  supportEmail: string;
}

export type V3PlanKind = "free" | "trial" | "monthly" | "yearly" | "lifetime";

export interface V3Plan extends ApiBilling {
  kind: V3PlanKind;
  /** Whole days left in the trial, or null outside one. */
  trialDaysLeft: number | null;
  paymentFailed: boolean;
}

/** The plan as the prototype names it (paywall.jsx): free | trial | monthly | yearly | lifetime. */
export function planKind(
  b: Pick<ApiBilling, "plan" | "isTrial" | "interval">
): V3PlanKind {
  if (b.plan === "LIFETIME") return "lifetime";
  if (b.isTrial) return "trial";
  if (b.plan === "PRO") return b.interval === "year" ? "yearly" : "monthly";
  return "free";
}

export function usePlan() {
  return useQuery({
    queryKey: qk.plan(),
    queryFn: async (): Promise<V3Plan> => {
      const b = await fetchJson<ApiBilling>("/api/billing");
      const kind = planKind(b);
      return {
        ...b,
        kind,
        trialDaysLeft:
          kind === "trial" && b.trialEndsAt
            ? Math.max(
                0,
                calendarDayDifference(newDate(b.trialEndsAt), newDate())
              )
            : null,
        paymentFailed: b.status === "PAYMENT_FAILED" || b.status === "PAST_DUE",
      };
    },
    staleTime: 5 * 60_000,
  });
}

/** `GET /api/needt/shell`: the sidebar's people, pinned docs and task counts. */
export function useShell() {
  return useQuery({
    queryKey: qk.shell(),
    queryFn: () => fetchJson<Record<string, unknown>>("/api/needt/shell"),
  });
}

/** A plan someone pays for (not Free, not the trial). */
export function isPaidKind(kind: V3PlanKind | undefined | null): boolean {
  return kind === "monthly" || kind === "yearly" || kind === "lifetime";
}

export const CHECKOUT_WATCH_EVERY_MS = 3_000;
export const CHECKOUT_WATCH_FOR_MS = 90_000;

let checkoutWatch: ReturnType<typeof setInterval> | null = null;

/**
 * Back from the payment page (`?billing=success`) the browser is usually
 * faster than Creem's webhook, so the first read of the plan still says Free
 * or trial and `staleTime` would keep saying it for five minutes. Read it
 * again every few seconds until a paid plan shows up, for at most 90 seconds.
 * Module-level, so it outlives the redirect screen that starts it; a second
 * call while one runs does nothing.
 */
export function watchPlanAfterCheckout(
  qc: QueryClient,
  { everyMs = CHECKOUT_WATCH_EVERY_MS, forMs = CHECKOUT_WATCH_FOR_MS } = {}
): void {
  if (checkoutWatch) return;
  const startedAt = Date.now();
  const stop = () => {
    if (checkoutWatch) clearInterval(checkoutWatch);
    checkoutWatch = null;
  };
  checkoutWatch = setInterval(() => {
    if (Date.now() - startedAt > forMs) return stop();
    void qc
      .refetchQueries({ queryKey: qk.plan() })
      .then(() => {
        if (isPaidKind(qc.getQueryData<V3Plan>(qk.plan())?.kind)) stop();
      })
      .catch(() => undefined);
  }, everyMs);
}
