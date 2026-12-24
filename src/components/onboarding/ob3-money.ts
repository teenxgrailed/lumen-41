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

/** Under the plan picker's gift bar: what each choice costs right now. */
export function plansChargeLine(days: {
  month: TrialDays;
  year: TrialDays;
}): string {
  if (days.month === null || days.year === null)
    return "Free costs nothing. Checkout shows what you pay today.";
  return days.month > 0 && days.year > 0
    ? "Pro has free days before the first charge. Lifetime is charged at checkout."
    : "Pro and Lifetime are charged at checkout. Free costs nothing.";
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
