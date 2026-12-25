"use client";

import { useEffect } from "react";

import {
  arrivalFromCookieHeader,
  expiredUtmCookie,
  utmCookie,
  utmFromSearch,
} from "@/lib/attribution";
import { CONSENT_CHANGED_EVENT, readConsent } from "@/lib/cookie-consent";
import {
  firstArrival,
  rememberArrival,
  signupSourceInBrowser,
} from "@/lib/signup-source";

/**
 * Keeps the campaign tags (`utm_*`) the visitor arrived with, so the server
 * can attach them when the account is created. Runs on every page load and
 * again when the visitor accepts the cookie banner on that same page.
 * Renders nothing. Without consent it removes the cookie instead.
 *
 * With `signupSourceInBrowser` on (off today) the first arrival wins and the
 * referring host is kept when there are no tags.
 */
export function AttributionCapture() {
  useEffect(() => {
    rememberArrival(window.location.search, document.referrer);
    const keep = () => {
      const secure = window.location.protocol === "https:";
      if (readConsent() !== "accepted") {
        // consent withdrawn or never given: forget any tags kept earlier
        document.cookie = expiredUtmCookie(secure);
        return;
      }
      const firstTouch = signupSourceInBrowser.enabled;
      // first touch: a later visit does not replace what is already kept
      if (
        firstTouch &&
        Object.keys(arrivalFromCookieHeader(document.cookie)).length
      ) {
        return;
      }
      const cookie = utmCookie(
        firstTouch ? firstArrival() : utmFromSearch(window.location.search),
        secure
      );
      if (cookie) document.cookie = cookie;
    };
    keep();
    window.addEventListener(CONSENT_CHANGED_EVENT, keep);
    return () => window.removeEventListener(CONSENT_CHANGED_EVENT, keep);
  }, []);
  return null;
}
