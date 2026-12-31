import { safeCallbackPath } from "@/lib/auth/callback-url";
import { SETUP_PATH, START_PATH } from "@/lib/onboarding/paths";

/**
 * Where a deep link was going when sign-in interrupted it (the landing's
 * `/settings?section=billing&checkout=pro-year`). Credentials sign-in carries
 * the callbackUrl by itself; the three detours that drop it are an OAuth
 * sign-up (NextAuth sends a new account to /setup), the first-run setup, and
 * the email-confirmation page. The sign-in screen leaves the path in a
 * short-lived cookie and whichever of those finishes first takes it, once.
 *
 * The cookie only ever holds a local path (`safeCallbackPath`), and is read
 * back through the same check, so it cannot become an open redirect.
 */
export const POST_AUTH_COOKIE = "needt-post-auth";
const MAX_AGE_SECONDS = 60 * 60;
const DEFAULT_PATH = safeCallbackPath(null);

type CookieJar = { cookie: string };

function worthKeeping(path: string): boolean {
  return (
    path !== DEFAULT_PATH &&
    !path.startsWith("/auth/") &&
    !path.startsWith("/api/") &&
    // Opening it signs the person out; the consent page next to it is fine.
    !path.startsWith("/oauth/logout") &&
    // Onboarding itself: remembered, it would send people round in a circle.
    !path.startsWith(SETUP_PATH) &&
    !path.startsWith(START_PATH)
  );
}

/** Remember a callbackUrl across the sign-up detours; ignores the default. */
export function rememberPostAuthPath(
  callbackUrl: string | null | undefined,
  jar: CookieJar = document
): void {
  const path = safeCallbackPath(callbackUrl);
  if (!worthKeeping(path)) return;
  const secure =
    typeof location !== "undefined" && location.protocol === "https:"
      ? "; Secure"
      : "";
  jar.cookie = `${POST_AUTH_COOKIE}=${encodeURIComponent(path)}; Path=/; Max-Age=${MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
}

/** The remembered path, cleared as it is read; null when there is none. */
export function takePostAuthPath(jar: CookieJar = document): string | null {
  const entry = jar.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${POST_AUTH_COOKIE}=`));
  if (!entry) return null;
  jar.cookie = `${POST_AUTH_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
  let value: string;
  try {
    value = decodeURIComponent(entry.slice(POST_AUTH_COOKIE.length + 1));
  } catch {
    return null;
  }
  const path = safeCallbackPath(value);
  return worthKeeping(path) ? path : null;
}

const pathnameOf = (path: string) => path.split(/[?#]/, 1)[0];

/** Where the app opens anyway: no destination somebody asked for. */
const OPENING_SCREENS = ["/today", "/calendar"];
/** Screens of the app that wait until onboarding is over. */
const AFTER_ONBOARDING = ["/connections", "/agents"];

export function waitsForOnboarding(path: string): boolean {
  return AFTER_ONBOARDING.includes(pathnameOf(path));
}

/**
 * Where finished onboarding goes: the link that brought the person to sign-up
 * (a buy link, Connections, an invitation), else `fallback`. Somebody who has
 * just paid inside onboarding is not sent to pay again.
 */
export function afterOnboardingPath(
  fallback: string,
  { paid = false }: { paid?: boolean } = {},
  jar: CookieJar = document
): string {
  const path = takePostAuthPath(jar);
  if (!path || OPENING_SCREENS.includes(pathnameOf(path))) return fallback;
  if (paid && /[?&]checkout=/.test(path)) return fallback;
  return path;
}
