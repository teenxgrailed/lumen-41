"use client";

import { useEffect } from "react";

import {
  arrivalFromCookieHeader,
  expiredUtmCookie,
  utmCookie,
} from "@/lib/attribution";
import { CONSENT_CHANGED_EVENT, readConsent } from "@/lib/cookie-consent";
import { firstArrival, rememberArrival } from "@/lib/signup-source";

/**
 * Keeps what the visitor first arrived with (campaign tags, else the referring
 * host), so the server can attach it when the account is created. Runs on every
 * page load and again when the visitor accepts the cookie banner on that same
 * page. Renders nothing. Without consent nothing goes on the device: the
 * arrival stays in this page's memory, and an old cookie is removed.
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
      // first touch: a later visit does not replace what is already kept
      if (Object.keys(arrivalFromCookieHeader(document.cookie)).length) return;
      const cookie = utmCookie(firstArrival(), secure);
      if (cookie) document.cookie = cookie;
    };
    keep();
    window.addEventListener(CONSENT_CHANGED_EVENT, keep);
    return () => window.removeEventListener(CONSENT_CHANGED_EVENT, keep);
  }, []);
  return null;
}
