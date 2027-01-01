"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import Link from "next/link";

import { serializeUtm, utmFromSearch } from "@/lib/attribution";
import {
  COOKIE_SETTINGS_EVENT,
  type ConsentChoice,
  clearLegacyAnalyticsFlag,
  loadAnalytics,
  readConsent,
  writeConsent,
} from "@/lib/cookie-consent";

/**
 * One-line cookie banner, mounted once in the root layout. It asks only a
 * visitor who arrived through a link with campaign tags (`utm_*`) and has not
 * answered yet: without tags there is no cookie to ask about. It also loads
 * the Umami counter on every visit: Umami is cookieless and sends no personal
 * data, so it needs no choice. The choice covers the one optional cookie, the
 * campaign tags (`needt_utm`); Decline keeps only strictly necessary storage. "Cookie settings" (Settings → Data & privacy) reopens it.
 *
 * A region, not a dialog: no focus trap, the page stays usable, and Escape
 * never changes the choice (with a saved choice it only closes the banner).
 */
export function CookieConsent({ umamiWebsiteId }: { umamiWebsiteId?: string }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<ConsentChoice | null>(null);
  const ref = useRef<HTMLElement>(null);
  const focusOnOpen = useRef(false);

  useEffect(() => {
    const current = readConsent();
    setSaved(current);
    clearLegacyAnalyticsFlag();
    loadAnalytics(umamiWebsiteId);
    if (!current && serializeUtm(utmFromSearch(window.location.search))) {
      setOpen(true);
    }
  }, [umamiWebsiteId]);

  useEffect(() => {
    const reopen = () => {
      focusOnOpen.current = true;
      setSaved(readConsent());
      setOpen(true);
    };
    window.addEventListener(COOKIE_SETTINGS_EVENT, reopen);
    return () => window.removeEventListener(COOKIE_SETTINGS_EVENT, reopen);
  }, []);

  useEffect(() => {
    if (open && focusOnOpen.current) {
      focusOnOpen.current = false;
      ref.current?.focus();
    }
  }, [open]);

  /* How much room the banner takes off the bottom of a phone, so pages can end
   * above it (cookie-consent.css). Gone as soon as the banner is. */
  useEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    const root = document.documentElement;
    const write = () =>
      root.style.setProperty(
        "--needt-consent-space",
        `${el.offsetHeight + 8}px`
      );
    write();
    const watch =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(write);
    watch?.observe(el);
    return () => {
      watch?.disconnect();
      root.style.removeProperty("--needt-consent-space");
    };
  }, [open]);

  const choose = useCallback((choice: ConsentChoice) => {
    writeConsent(choice);
    setSaved(choice);
    setOpen(false);
  }, []);

  if (!open) return null;

  return (
    <section
      ref={ref}
      aria-label="Cookie consent"
      tabIndex={-1}
      data-assistant-avoid
      className="needt-consent"
      onKeyDown={(e) => {
        if (e.key === "Escape" && saved) setOpen(false);
      }}
    >
      <p className="needt-consent__text">
        Remember which ad sent you?{" "}
        <Link href="/privacy" className="needt-consent__link">
          Privacy
        </Link>
      </p>
      <div className="needt-consent__actions">
        <button
          type="button"
          className="needt-consent__btn"
          onClick={() => choose("declined")}
        >
          No
        </button>
        <button
          type="button"
          className="needt-consent__btn"
          onClick={() => choose("accepted")}
        >
          Yes
        </button>
      </div>
    </section>
  );
}
