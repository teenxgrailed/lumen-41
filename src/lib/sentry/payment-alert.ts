/**
 * The names a payment problem may carry to Sentry. The privacy filter drops
 * every message, so without a name such an event reads "<unlabeled event>".
 * A closed list written here: nothing from a payment or a person can pass.
 */
export const PAYMENT_ALERTS = [
  "paid-not-granted",
  "pro-on-lifetime",
  "refund-not-applied",
  "webhook-failed",
  "checkout-unchecked",
  "cancel-not-done",
] as const;

export type PaymentAlert = (typeof PAYMENT_ALERTS)[number];

/** The Sentry tag, e.g. `payment_alert:paid-not-granted`. */
export const PAYMENT_ALERT_TAG = "payment_alert";

export function paymentAlertOf(value: unknown): PaymentAlert | undefined {
  return PAYMENT_ALERTS.find((name) => name === value);
}
