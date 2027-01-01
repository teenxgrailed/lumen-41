/**
 * Paywall logic: which plan is picked, what the call to action says, what a
 * plan is called. Pure. Every number and price string comes from the one
 * module (`NEEDT_PRICING` via `priceStrings` in ./pricing); "N of 300 left" is
 * the server's count (`GET /api/billing` -> `lifetimeLeft`), never a constant.
 */
import { PLAN_LIMITS, type PlanLimits } from "@/lib/plan-limits";

import {
  NO_TRIAL_DATA,
  type ProTrial,
  paidSubFor,
  renewalFor,
} from "./charge-words";
import type { V3Plan } from "./hooks/plan";
import { priceStrings } from "./pricing";
import { showsStudentPrices } from "./student-prices";

const BASE_PRICE = priceStrings();
const PRICE = BASE_PRICE;
const STUDENT_PRICE = priceStrings(undefined, { student: true });
const PRICE_CAP = PRICE.lifetimeCap;

/** The meter's fill, 0-100, or null when the server has not counted. */
export function lifetimeLeftPct(
  left: number | null | undefined
): number | null {
  if (left == null || !Number.isFinite(left)) return null;
  const n = Math.max(0, Math.min(PRICE_CAP, Math.floor(left)));
  return Math.round((n / PRICE_CAP) * 100);
}

/** The paywall's plan picks: "monthly" | "annual" (Pro yearly) | "lifetime". */
const TRIAL_AFTER =
  "When the trial ends you go back to Free unless you choose a plan — we’ll remind you 3 days before.";

export type PaywallPick = "monthly" | "annual" | "lifetime";

export function paywallPick(value: unknown): PaywallPick {
  return value === "monthly" || value === "lifetime" ? value : "annual";
}

/** What a pick sends to `POST /api/billing/checkout`. */
export function checkoutSelection(pick: PaywallPick) {
  if (pick === "lifetime") return { plan: "lifetime" as const };
  return {
    plan: "pro" as const,
    interval: pick === "monthly" ? ("month" as const) : ("year" as const),
  };
}

export interface PaywallCta {
  label: string;
  sub: string;
  /** Why the button is off, shown in place of `sub`; null when it works. */
  blocked: string | null;
  /**
   * The renewal terms under a subscribe button (price, period, automatic
   * renewal until cancelled, where to cancel; Lifetime: one payment). Null on
   * the free trial, which has no card and no charge.
   */
  terms: string | null;
  /**
   * What the button does: `trial` starts the free trial (no card, no
   * payment), `checkout` goes to the payment provider.
   */
  action: "trial" | "checkout";
}

/**
 * Whether the button needs the withdrawal-right box ticked first (Terms 5.5):
 * only a button that goes to the payment provider. The free trial takes no
 * payment, and a blocked button does nothing.
 */
export function paywallNeedsWaiver(
  cta: Pick<PaywallCta, "action" | "blocked">
): boolean {
  return cta.action === "checkout" && cta.blocked === null;
}

type PlanFacts =
  | (Pick<V3Plan, "kind" | "configured" | "lifetimeAvailable"> &
      Partial<
        Pick<
          V3Plan,
          "checkoutEnabled" | "trialEligible" | "student" | "discountApplied"
        >
      >)
  | null;

/**
 * The call to action under the plan cards.
 *
 * The prototype's button started the trial on the spot. Here the server
 * grants the trial when the email is confirmed, so most people are already in
 * it or past it. Someone on Free whom the server says can still have one
 * (`trialEligible`) gets "Start 14-day free trial" for either Pro card, and it
 * starts the trial: no card, no payment, so it works while checkout is closed.
 * Everyone else's Pro buttons go to checkout and say so. Payments that are
 * not configured turn the button off and say why; nothing pretends to
 * succeed.
 */
export function paywallCta(
  pick: PaywallPick,
  plan: PlanFacts,
  trial: ProTrial = NO_TRIAL_DATA
): PaywallCta {
  const kind = plan?.kind ?? "free";
  /* A verified student's Pro buttons name the student price; Lifetime's is
     the same in both. */
  const PRICE = showsStudentPrices(plan) ? STUDENT_PRICE : BASE_PRICE;
  const owned =
    (pick === "lifetime" && kind === "lifetime") ||
    (pick !== "lifetime" &&
      (kind === "monthly" || kind === "yearly") &&
      plan !== null);
  /* "No card needed" is true only of the trial; a checkout takes a card. */
  const days = pick === "monthly" ? trial.month : trial.year;
  const paidSub = offersTrial(plan) ? PRICE.trialShort : paidSubFor(days);
  /* During Needt's own trial: a checkout that charges at once says so. */
  const trialSub =
    days === 0
      ? "Pro is charged at checkout. Your trial days are not added on top."
      : TRIAL_AFTER;
  const base: Omit<PaywallCta, "blocked" | "action"> =
    pick === "lifetime"
      ? {
          label: `Get Lifetime · ${PRICE.lifetime}`,
          sub: "One payment · Pro for good",
          terms: PRICE.renewalLifetime,
        }
      : pick === "monthly"
        ? {
            label: `Choose Pro · ${PRICE.monthly} / month`,
            sub: kind === "trial" ? trialSub : paidSub,
            terms: renewalFor(PRICE.renewalMonthly, days),
          }
        : {
            label: `Choose Pro · ${PRICE.yearly} / year`,
            sub: kind === "trial" ? trialSub : paidSub,
            terms: renewalFor(PRICE.renewalYearly, days),
          };

  if (kind === "lifetime") {
    return {
      ...base,
      label: "Lifetime is yours",
      blocked: "Thank you — Pro for good.",
      action: "checkout",
    };
  }
  if (owned) {
    return {
      ...base,
      label: "Current plan",
      blocked: "This is the plan you are on.",
      action: "checkout",
    };
  }
  /* The trial costs nothing, so it does not wait for checkout to open. */
  if (pick !== "lifetime" && kind === "free" && plan?.trialEligible === true) {
    return {
      label: PRICE.trialCta,
      sub: PRICE.trialShort,
      terms: null,
      blocked: null,
      action: "trial",
    };
  }
  /* Checkout is closed unless the server's `billing_checkout` switch says
     otherwise; a response without the field counts as closed. */
  if (plan && (!plan.configured || plan.checkoutEnabled !== true)) {
    return {
      ...base,
      blocked: "Checkout opens soon. Nothing is charged until it does.",
      action: "checkout",
    };
  }
  if (pick === "lifetime" && plan && !plan.lifetimeAvailable) {
    return {
      ...base,
      label: "Lifetime is closed",
      blocked: `All ${PRICE_CAP} Lifetime plans are taken.`,
      action: "checkout",
    };
  }
  return { ...base, blocked: null, action: "checkout" };
}

/** The one-line summary of a plan for the account banner and Settings. */
export function planLine(plan: Pick<V3Plan, "kind" | "trialDaysLeft">): string {
  switch (plan.kind) {
    case "trial": {
      const n = plan.trialDaysLeft;
      return n == null
        ? "Pro trial"
        : `Pro trial · ${n} ${n === 1 ? "day" : "days"} left`;
    }
    case "monthly":
      return `Pro · ${PRICE.monthly} / month`;
    case "yearly":
      return `Pro · ${PRICE.yearly} / year`;
    case "lifetime":
      return "Lifetime · thank you";
    default:
      return "Free";
  }
}

/**
 * Whether this account can still start the free trial: Free, address
 * confirmed, and no trial yet under it (`trialEligible` from the server).
 * Every "Try Pro free for N days" line asks this first, so an account whose
 * trial has ended is not offered another one.
 */
export function offersTrial(
  plan:
    | (Pick<V3Plan, "kind"> & Partial<Pick<V3Plan, "trialEligible">>)
    | null
    | undefined
): boolean {
  return plan?.kind === "free" && plan.trialEligible === true;
}

/** Pro features are on for the trial and every paid plan. */
export function isPro(kind: V3Plan["kind"] | undefined | null): boolean {
  return (
    kind === "trial" ||
    kind === "monthly" ||
    kind === "yearly" ||
    kind === "lifetime"
  );
}

export interface ProLimitFacts {
  used: number;
  max: number;
  noun: string;
}

/** "1 of 1 mail accounts" / "3 boards · Free includes 1" (ProLimit). */
export function proLimitText({ used, max, noun }: ProLimitFacts): string {
  return used > max
    ? `${used} ${noun} · Free includes ${max}`
    : `${used} of ${max} ${noun}`;
}

/** The "Upgrade for more" link shows once the Free allowance is used up. */
export function proLimitFull({ used, max }: ProLimitFacts): boolean {
  return used >= max;
}

/* ── What each plan includes, from the limits the server enforces ─────────── */

type Limits = PlanLimits;

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** "1 calendar" / "Unlimited calendars"; null when the plan has none. */
function countLine(n: number | null, one: string, many: string): string | null {
  if (n === null) return `Unlimited ${many}`;
  if (n <= 0) return null;
  return plural(n, one, many);
}

// No line for booking pages until the app has a screen for them again.
function limitLines(l: Limits): string[] {
  const tasks =
    l.autoScheduledTasks === null
      ? "Unlimited auto-scheduled tasks"
      : l.autoScheduledTasks > 0
        ? `${plural(l.autoScheduledTasks, "auto-scheduled task", "auto-scheduled tasks")} a month`
        : null;
  return [
    countLine(l.calendars, "calendar", "calendars"),
    tasks,
    countLine(l.boards, "board", "boards"),
    countLine(l.mailboxes, "mail account", "mail accounts"),
    l.remindersPerTask === null
      ? "Unlimited reminders per task"
      : countLine(
          l.remindersPerTask,
          "reminder per task",
          "reminders per task"
        ),
  ].filter((x): x is string => x !== null);
}

/** The Free line: what every account has, then the Free limits. */
export function freeIncludes(l: Limits = PLAN_LIMITS.FREE): string[] {
  return ["Tasks and projects", "Docs", ...limitLines(l)];
}

/** "Every Pro plan includes": AI (no counts), the Pro limits, Pro switches. */
export function proIncludes(
  l: Limits = PLAN_LIMITS.PRO
): ReadonlyArray<readonly [string, string | null]> {
  const out: Array<readonly [string, string | null]> = [];
  if (l.aiAgent) out.push(["AI included", "Plan my day and Ask Needt"]);
  for (const line of limitLines(l)) out.push([line, null]);
  if (l.focusStats || l.advancedFocusModes)
    out.push([
      l.focusStats && l.advancedFocusModes
        ? "Focus stats and advanced focus modes"
        : l.focusStats
          ? "Focus stats"
          : "Advanced focus modes",
      null,
    ]);
  if (l.advancedNudges) out.push(["Advanced nudges", null]);
  return out;
}

/* ── Keep Pro: the words on the upgrade card ──────────────────────────────── */

/** The one footer line of the upgrade card. Data is never deleted. */
export const KEEP_PRO_FOOT =
  "Everything you made stays. Pro features become read-only on Free.";

const KP_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const KP_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** "Fri, 4 Dec" for an ISO date; "" when it does not parse. */
export function keepProDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${KP_DAYS[d.getDay()]}, ${d.getDate()} ${KP_MONTHS[d.getMonth()]}`;
}

export interface KeepProFacts {
  kind: V3Plan["kind"];
  trialEndsAt?: string | null;
  trialEligible?: boolean;
}

/**
 * The title and the one grey line of the upgrade card: "Keep Pro" with the
 * trial's last day while it runs, "Your trial has ended" after it; "Get Pro"
 * for a Free account that can still start one; "Pro" for a paid plan.
 */
export function keepProCopy(
  plan: KeepProFacts | null | undefined,
  feature: string | null = null
): { title: string; line: string | null } {
  const kind = plan?.kind ?? "free";
  if (kind === "trial") {
    const d = keepProDate(plan?.trialEndsAt);
    return { title: "Keep Pro", line: d ? `Trial ends ${d}` : null };
  }
  if (kind === "free") {
    if (plan?.trialEligible === true) return { title: "Get Pro", line: null };
    return {
      title: "Keep Pro",
      line: plan ? "Your trial has ended" : null,
    };
  }
  return { title: "Pro", line: feature ? null : "This is your plan" };
}

/** The five or six lines of "what Pro includes" on the upgrade card. */
export function keepProItems(l: Limits = PLAN_LIMITS.PRO): string[] {
  return proIncludes(l)
    .map(([t]) => t)
    .slice(0, 6);
}
