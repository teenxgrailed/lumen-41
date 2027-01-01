"use client";

import { useEffect } from "react";

import { expiredUtmCookie, utmCookie, utmFromSearch } from "@/lib/attribution";
import { CONSENT_CHANGED_EVENT, readConsent } from "@/lib/cookie-consent";

/**
 * Keeps the campaign tags (`utm_*`) the visitor arrived with, so the server
 * can attach them when the account is created. Runs on every page load and
 * again when the visitor accepts the cookie banner on that same page.
 * Renders nothing. Without consent it removes the cookie instead.
 */
export function AttributionCapture() {
  useEffect(() => {
    /* Held in memory only: the visitor may move to a page without the tags
       before answering the banner. */
    const arrived = utmFromSearch(window.location.search);
    const keep = () => {
      if (readConsent() !== "accepted") {
        // consent withdrawn or never given: forget any tags kept earlier
        document.cookie = expiredUtmCookie(
          window.location.protocol === "https:"
        );
        return;
      }
      const cookie = utmCookie(
        { ...arrived, ...utmFromSearch(window.location.search) },
        window.location.protocol === "https:"
      );
      if (cookie) document.cookie = cookie;
    };
    keep();
    window.addEventListener(CONSENT_CHANGED_EVENT, keep);
    return () => window.removeEventListener(CONSENT_CHANGED_EVENT, keep);
  }, []);
  return null;
}
