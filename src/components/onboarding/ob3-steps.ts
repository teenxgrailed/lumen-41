import { NEEDT_PRICING, formatBillingPriceExact } from "@/lib/creem/config";
import { PLAN_LIMITS } from "@/lib/plan-limits";

/** The 16 screens, in order. */
export const STEPS3 = [
  "welcome",
  "name",
  "cats",
  "tasks",
  "repeats",
  "priority",
  "days",
  "rhythm",
  "calendar",
  "week",
  "notify",
  "account",
  "verify",
  "plans",
  "card",
  "opening",
] as const;
export type Step3 = (typeof STEPS3)[number];

/**
 * Screens that count towards "n of 13" on the phone: all but the welcome,
 * the card (it hands over to checkout) and the opening.
 */
export const COUNTED3: readonly Step3[] = STEPS3.filter(
  (s) => s !== "welcome" && s !== "card" && s !== "opening"
);

/** The header groups the steps into four parts people can read. */
export const PHASES: ReadonlyArray<readonly [string, readonly Step3[]]> = [
  ["About you", ["name", "cats", "tasks", "repeats", "priority"]],
  ["Your time", ["days", "rhythm", "calendar"]],
  ["Your week", ["week", "notify"]],
  ["Account", ["account", "verify", "plans", "card"]],
];

/** Dark screens; the week is dark too while Needt plans it (Ob3Flow `building`). */
export const DARK_STEPS: readonly Step3[] = ["opening"];

/** They move on by themselves, so the browser's Back never stops on them. */
export const PASSING_STEPS: readonly Step3[] = ["verify"];

/**
 * Everything after "account" belongs to an account: confirming it, the
 * plan, the card and writing the week. Without a session the flow stops
 * on "account" (the page redirects there, the client clamps to it).
 */
export const ACCOUNT_STEP_INDEX = STEPS3.indexOf("account");

/** The furthest screen a visitor may stand on, with or without a session. */
export const clampStepForSession = (index: number, signedIn: boolean) =>
  signedIn ? index : Math.min(index, ACCOUNT_STEP_INDEX);

export const isStep = (v: unknown): v is Step3 =>
  typeof v === "string" && (STEPS3 as readonly string[]).includes(v);

/** What Pro adds: same list and order as needt.app/pricing. */
export const PRO_ADDS = [
  ["planday", "Plan my day", "The agent puts your tasks into real hours"],
  [
    "rebuild",
    "Rebuilds when plans move",
    "A meeting moves, the rest of the day shifts",
  ],
  ["calendar", "All your calendars", "Google, Outlook and iCloud on one grid"],
  [
    "tasks",
    "Unlimited auto-scheduling",
    `Every task gets a slot, not ${PLAN_LIMITS.FREE.autoScheduledTasks} a month`,
  ],
  ["mail", "Mail inside Needt", "Up to 3 mailboxes, email to task"],
  ["ai", "Ask Needt", "Needt's AI knows your day and can change it"],
  ["booking", "Booking pages", "People book time that fits your plan"],
  ["stats", "Focus stats", "See where the week went"],
] as const;

/** Prices come from src/lib/creem/config.ts and nowhere else. */
export const PRICES = (() => {
  const month = NEEDT_PRICING.pro.month.amountCents;
  const year = NEEDT_PRICING.pro.year.amountCents;
  return {
    month: formatBillingPriceExact(month),
    year: formatBillingPriceExact(year),
    yearPerMonth: formatBillingPriceExact(Math.round(year / 12)),
    save: Math.round((1 - year / (month * 12)) * 100),
    lifetime: formatBillingPriceExact(NEEDT_PRICING.lifetime.amountCents),
    seats: NEEDT_PRICING.lifetime.cap,
    freeTasks: PLAN_LIMITS.FREE.autoScheduledTasks ?? 0,
    freeCalendars: PLAN_LIMITS.FREE.calendars ?? 1,
    trialDays: NEEDT_PRICING.trialDays,
  };
})();

export const longDate = (d: Date) =>
  d.toLocaleDateString("en", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });

export const giftEndFromNow = () => {
  const d = new Date();
  d.setDate(d.getDate() + PRICES.trialDays);
  return d;
};

/**
 * The step an address names. Three screens are gone, and their addresses are
 * still out there: in confirmation mails ("gift") and in checkouts that were
 * open when the flow changed ("bar"); planning is now part of the week.
 */
export const stepFromAddress = (v: string | undefined): string | undefined =>
  v === "gift"
    ? "plans"
    : v === "bar"
      ? "opening"
      : v === "thinking"
        ? "week"
        : v;
