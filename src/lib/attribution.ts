/**
 * Campaign attribution (UTM). The landing site forwards `utm_source`,
 * `utm_medium`, `utm_campaign`, `utm_term` and `utm_content` on its sign-up
 * links; the app keeps them in a short-lived first-party cookie
 * (`needt_utm`) and the server attaches them to the `signup_completed`
 * event. With the `signup_source` flag on, the server also stores them once per
 * new account (`signup-source-server.ts`). First touch and the referring host
 * apply only with `signupSourceInBrowser` on (`signup-source.ts`).
 *
 * The cookie is written only after the visitor accepted analytics (see
 * `cookie-consent.ts`); without consent nothing is kept and the event simply
 * carries no tags. A tag holds a campaign label, never a person.
 */
import { parseConsent } from "@/lib/cookie-consent";

export const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
] as const;

export type UtmKey = (typeof UTM_KEYS)[number];
export type UtmTags = Partial<Record<UtmKey, string>>;

export const UTM_COOKIE = "needt_utm";
/** 30 days: a visit to the sign-up a few weeks later still counts. */
export const UTM_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

const MAX_VALUE_LENGTH = 100;
/** Letters, digits and the punctuation campaign names use. No markup. */
const SAFE_VALUE = /^[\p{L}\p{N} _.:+/-]+$/u;
/** Some mail tools fill a tag with the subscriber's address: never keep one. */
const LOOKS_LIKE_EMAIL = /\S+(@|%40)\S+/;

function cleanValue(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim().slice(0, MAX_VALUE_LENGTH);
  if (!value || LOOKS_LIKE_EMAIL.test(value)) return null;
  return SAFE_VALUE.test(value) ? value : null;
}

/** The UTM tags in a query string (`?utm_source=x`), cleaned. */
export function utmFromSearch(search: string): UtmTags {
  const params = new URLSearchParams(search);
  const tags: UtmTags = {};
  for (const key of UTM_KEYS) {
    const value = cleanValue(params.get(key));
    if (value) tags[key] = value;
  }
  return tags;
}

/**
 * What a visit arrived with: the campaign tags, or, only when there are none,
 * the referring site's host name. Never a full address, path or search term.
 */
export type Arrival = UtmTags & { ref_host?: string };

/** Our own hosts and the screens of a sign-in or a checkout: not a source. */
const NOT_A_SOURCE =
  /^(localhost|(.+\.)?needt\.app|accounts\.(google|youtube)\.com|login\.(microsoftonline|live)\.com|(appleid|account)\.apple\.com|api\.(x|twitter)\.com|(.+\.)?creem\.io)$/;
/** A public host name: dotted, ending in letters. No IPs, no intranet names. */
const HOST_NAME = /^([a-z0-9-]+\.)+([a-z]{2,24}|xn--[a-z0-9-]{2,40})$/;
const NOT_PUBLIC = /\.(local|localhost|internal|lan|home|corp|intranet)$/;

export function cleanReferrerHost(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const host = raw
    .trim()
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^www\./, "");
  if (host.length > MAX_VALUE_LENGTH || !HOST_NAME.test(host)) return null;
  return NOT_PUBLIC.test(host) || NOT_A_SOURCE.test(host) ? null : host;
}

/** The arrival in a query string: `utm_*`, else the landing's `ref_host`. */
export function arrivalFromSearch(search: string): Arrival {
  const tags: Arrival = utmFromSearch(search);
  if (Object.keys(tags).length) return tags;
  const host = cleanReferrerHost(new URLSearchParams(search).get("ref_host"));
  return host ? { ref_host: host } : {};
}

/** The arrival of a page view: its query string, else `document.referrer`. */
export function arrivalFromVisit(search: string, referrer: string): Arrival {
  const fromSearch = arrivalFromSearch(search);
  if (Object.keys(fromSearch).length || !referrer) return fromSearch;
  try {
    const url = new URL(referrer);
    if (url.protocol !== "https:" && url.protocol !== "http:") return {};
    const host = cleanReferrerHost(url.hostname);
    return host ? { ref_host: host } : {};
  } catch {
    return {};
  }
}

/** The cookie value for an arrival, or null when there is nothing to keep. */
export function serializeUtm(tags: Arrival): string | null {
  const params = new URLSearchParams();
  for (const key of UTM_KEYS) {
    const value = cleanValue(tags[key]);
    if (value) params.set(key, value);
  }
  const host = cleanReferrerHost(tags.ref_host);
  if (host && !params.toString()) params.set("ref_host", host);
  const text = params.toString();
  return text || null;
}

/** The Set-Cookie string for the tags, or null when there are none. */
export function utmCookie(tags: Arrival, secure: boolean): string | null {
  const value = serializeUtm(tags);
  if (!value) return null;
  return [
    `${UTM_COOKIE}=${encodeURIComponent(value)}`,
    `Max-Age=${UTM_MAX_AGE_SECONDS}`,
    "Path=/",
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

/** The decoded value of the tags cookie, or "" when absent or broken. */
function utmCookieValue(cookieHeader: string | null): string {
  if (!cookieHeader) return "";
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name !== UTM_COOKIE) continue;
    try {
      return decodeURIComponent(rest.join("="));
    } catch {
      return "";
    }
  }
  return "";
}

/** The tags in a `Cookie` header; empty when the cookie is absent or broken. */
export function utmFromCookieHeader(cookieHeader: string | null): UtmTags {
  return utmFromSearch(utmCookieValue(cookieHeader));
}

/** Like `utmFromCookieHeader`, with the referring host when that was kept. */
export function arrivalFromCookieHeader(cookieHeader: string | null): Arrival {
  return arrivalFromSearch(utmCookieValue(cookieHeader));
}

/** The Set-Cookie string that removes the cookie (consent withdrawn). */
export function expiredUtmCookie(secure: boolean): string {
  return [
    `${UTM_COOKIE}=`,
    "Max-Age=0",
    "Path=/",
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

/**
 * The tags in a `Cookie` header, but only while the visitor's analytics
 * choice in the same header is "accepted". Anything else gives no tags, even
 * when an old `needt_utm` cookie is still there.
 */
export function consentedUtmFromCookieHeader(
  cookieHeader: string | null
): UtmTags {
  if (!cookieHeader || parseConsent(cookieHeader) !== "accepted") return {};
  return utmFromCookieHeader(cookieHeader);
}
