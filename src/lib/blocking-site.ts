/**
 * What counts as a site in a blocking profile. Pure, so the API schema and the
 * Settings editor read the same rule.
 */
const HOST = /^(\*\.)?([a-z0-9-]+\.)+[a-z0-9-]{2,}$/;

/**
 * A site as a person types it ("https://www.YouTube.com/feed", "x.com",
 * "*.reddit.com") reduced to the host the blockers compare against. Returns
 * null for anything that is not a host name.
 */
export function normalizeSite(input: string): string | null {
  let value = input.trim().toLowerCase();
  if (!value) return null;
  const wildcard = value.startsWith("*.");
  if (wildcard) value = value.slice(2);
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  value = value.split(/[/?#]/)[0].split("@").pop() ?? "";
  value = value.replace(/:\d+$/, "").replace(/\.$/, "");
  if (!wildcard) value = value.replace(/^www\./, "");
  const host = wildcard ? `*.${value}` : value;
  return HOST.test(host) ? host : null;
}

/** A macOS bundle id, e.g. "com.tinyspeck.slackmacgap". */
export const BUNDLE_ID = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

/** The most profiles one person keeps. */
export const BLOCKING_PROFILES_MAX = 20;
/** The most sites, apps or keywords one list holds. */
export const BLOCKING_LIST_MAX = 500;
