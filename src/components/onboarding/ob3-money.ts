/**
 * What the onboarding may say about money. Whether a Pro checkout charges today
 * or after free days is a setting on the Creem product, so every sentence here
 * takes the days the server read from Creem: a number, 0 (charged at
 * checkout) or null (unknown, so no amount and no date is promised).
 */
export type TrialDays = number | null;

export const REFUND_LINE = "Cancel any time. Refunds within 14 days.";

export function firstChargeDate(days: number, from: Date = new Date()) {
  const d = new Date(from);
  d.setDate(d.getDate() + days);
  return d;
}

/** The line under the card step's heading, for Pro. */
export function cardLead(days: TrialDays, chargeDate: string): string {
  if (days === null)
    return "The checkout page shows what you pay today before you confirm.";
  return days > 0
    ? `Nothing is charged today. Your first payment is on ${chargeDate}.`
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
  chargeDate: string
): string {
  if (plan === "life") return "Lifetime is charged at checkout.";
  if (plan !== "pro") return "Free costs nothing.";
  if (days === null) return "Checkout shows what you pay today.";
  if (days === 0) return "Pro is charged at checkout.";
  return `${days} free ${days === 1 ? "day" : "days"} from checkout, first charge on ${chargeDate}.`;
}

/** The renewal terms, with "charged at checkout" made true for this product. */
export function renewalFor(
  terms: string,
  days: TrialDays,
  chargeDate: string
): string {
  if (days === null) return terms.replace(", charged at checkout", "");
  return days > 0
    ? terms.replace("charged at checkout", `first charged on ${chargeDate}`)
    : terms;
}
