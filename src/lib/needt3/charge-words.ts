/**
 * What any buy screen may say about when Pro is charged. Whether a checkout
 * charges today or after free days is a setting on the Creem product, so
 * every sentence takes the days the server read from Creem (`proTrialDays`):
 * a number, 0 (charged at checkout) or null (unknown, so no amount and no
 * date is promised). Onboarding, both paywalls and Settings all read these.
 */
export type TrialDays = number | null;
export type ProTrial = { month: TrialDays; year: TrialDays };
export const NO_TRIAL_DATA: ProTrial = { month: null, year: null };

export const REFUND_LINE = "Cancel any time. Refunds within 14 days.";

export function firstChargeDate(days: number, from: Date = new Date()) {
  const d = new Date(from);
  d.setDate(d.getDate() + days);
  return d;
}

/** "Thu, Jan 7": the first charge for a checkout made now. */
export function chargeDay(days: TrialDays): string {
  return firstChargeDate(days ?? 0).toLocaleDateString("en", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

const freeDays = (days: number) =>
  `${days} free ${days === 1 ? "day" : "days"}`;

/**
 * The line under the onboarding card step's heading, for Pro. `gift`: the
 * app's own gift is running, and Creem knows nothing about its days.
 */
export function cardLead(
  days: TrialDays,
  chargeDate: string,
  gift = false
): string {
  if (days === null)
    return "The checkout page shows what you pay today before you confirm.";
  if (days > 0)
    return `Nothing is charged today. Your first payment is on ${chargeDate}.`;
  return gift
    ? "Your card is charged today. Your gift days are not added on top."
    : "Your card is charged today.";
}

/**
 * Under the plan picker's gift bar: what the chosen option costs, and when.
 * `days` and `chargeDate` are for the chosen Pro interval. Creem's trial starts
 * at checkout, so its date is not the day the gift ends.
 */
export function plansChargeLine(
  plan: "pro" | "life" | "free" | "none",
  days: TrialDays,
  chargeDate: string,
  gift = false
): string {
  if (plan === "life") return "Lifetime is charged at checkout.";
  if (plan !== "pro") return "Free costs nothing.";
  if (days === null) return "Checkout shows what you pay today.";
  if (days > 0)
    return `${freeDays(days)} from checkout, first charge on ${chargeDate}.`;
  return gift
    ? "Pro is charged today. Your gift days are not added on top."
    : "Pro is charged at checkout.";
}

/** The renewal terms, with "charged at checkout" made true for this product. */
export function renewalFor(
  terms: string,
  days: TrialDays,
  chargeDate: string = chargeDay(days)
): string {
  if (days === null) return terms.replace(", charged at checkout", "");
  return days > 0
    ? terms.replace("charged at checkout", `first charged on ${chargeDate}`)
    : terms;
}

/** Under a Pro checkout button: what paying by card means today. */
export function paidSubFor(days: TrialDays): string {
  if (days === null) return "Card details are entered at checkout";
  return days > 0
    ? `${freeDays(days)}, then paid by card`
    : "Paid by card at checkout";
}

/**
 * For a screen whose buttons go to checkout for either interval (Settings):
 * when each one is charged. Empty while unknown.
 */
export function whenCharged({ month, year }: ProTrial): string {
  const one = (days: number) =>
    days > 0
      ? `has ${freeDays(days)} before the first charge`
      : "is charged at checkout";
  if (month === null || year === null) return "";
  if (month === year) return `Pro ${one(month)}.`;
  return `Monthly ${one(month)}. Yearly ${one(year)}.`;
}
