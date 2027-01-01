/**
 * "Connect your AI", offered once after onboarding (flag
 * `connect_ai_offer`). Client-safe: the paths and the one preference.
 */

/** `UserSettings.prefs` key: what is left of the offer for this account. */
export const CONNECT_AI_PREF = "connectAiOffer";
/** A calendar was picked in onboarding: offer once that step is done. */
export const CONNECT_AI_AFTER_CALENDAR = "after-calendar";
/** Offered (or no longer due): never again. */
export const CONNECT_AI_SHOWN = "shown";

export const CONNECT_AI_PATH = "/start/ai";

/** The offer, and where "Skip" leads from it. */
export const connectAiPath = (next: string) =>
  `${CONNECT_AI_PATH}?next=${encodeURIComponent(next)}`;

export function goToConnectAi(next: string) {
  window.location.assign(connectAiPath(next));
}
