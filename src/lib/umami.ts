import { sharesUsage } from "@/lib/usage-pref";

/**
 * Umami custom events from the browser. A no-op when the tracker did not load
 * (no website id, Do Not Track, an ad blocker, tests).
 */
type UmamiWindow = {
  umami?: { track?: (name: string, data?: Record<string, unknown>) => void };
};

export function trackEvent(name: string, data?: Record<string, unknown>) {
  try {
    if (typeof window === "undefined") return;
    (window as unknown as UmamiWindow).umami?.track?.(name, data);
  } catch {
    /* analytics must never break the screen */
  }
}

/**
 * A product event about what a signed-in person did: sent only when their
 * "Share usage data" switch is known to be on. `prefs` is undefined until the
 * settings have loaded, and then nothing is sent.
 */
export function trackAccountEvent(
  prefs: Record<string, unknown> | undefined,
  name: string,
  data?: Record<string, unknown>
) {
  if (!prefs || !sharesUsage(prefs)) return;
  trackEvent(name, data);
}
