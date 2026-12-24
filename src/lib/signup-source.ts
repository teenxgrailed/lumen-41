/**
 * The browser half of "where did this sign-up come from". OFF until the
 * constant below is turned on: then the browser behaves exactly as before
 * (last-touch `utm_*` cookie after Accept, no referrer, nothing extra in the
 * sign-up request). The server flag `signup_source` cannot be read here
 * without a new request on every page, so this is a second switch.
 *
 * When on, the first arrival of a page load is held in memory only (nothing on
 * the device) and sent with the sign-up request itself. Nothing is sent after
 * Decline, or with Do Not Track or Global Privacy Control and no Accept.
 */
import {
  type Arrival,
  arrivalFromSearch,
  arrivalFromVisit,
  serializeUtm,
} from "@/lib/attribution";
import { readConsent } from "@/lib/cookie-consent";

/** Turn on only after the privacy page says so (an object so tests can flip it). */
export const signupSourceInBrowser = { enabled: false as boolean };

let arrival: Arrival = {};

/** First one wins; a view with nothing to say leaves room for a later one. */
export function rememberArrival(search: string, referrer: string): void {
  if (!signupSourceInBrowser.enabled || Object.keys(arrival).length) return;
  arrival = arrivalFromVisit(search, referrer);
}

export function firstArrival(): Arrival {
  return arrival;
}

/** Tests only. */
export function forgetArrival(): void {
  arrival = {};
}

/**
 * The query string to send with a sign-up (`utm_source=x`), or undefined.
 * The server cleans it again and decides whether anything is kept.
 */
export function carriedAttribution(): string | undefined {
  if (!signupSourceInBrowser.enabled || typeof window === "undefined") {
    return undefined;
  }
  const consent = readConsent();
  if (consent === "declined") return undefined;
  const nav = window.navigator as Navigator & {
    globalPrivacyControl?: boolean;
  };
  if (
    consent !== "accepted" &&
    (nav.doNotTrack === "1" || nav.globalPrivacyControl === true)
  ) {
    return undefined;
  }
  /* The address bar first: the sign-up link carries the landing's tags. */
  const now = arrivalFromSearch(window.location.search);
  if (Object.keys(now).length) rememberArrival(window.location.search, "");
  return serializeUtm(arrival) ?? undefined;
}

/** For `signIn(...)`: the field only when there is something to send. */
export function attributionField(): { attribution?: string } {
  const attribution = carriedAttribution();
  return attribution ? { attribution } : {};
}
