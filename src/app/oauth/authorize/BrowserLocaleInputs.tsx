"use client";

import { useEffect, useState } from "react";

import { browserLocale } from "@/lib/needt3/locale-defaults";

/**
 * The browser's zone and language, carried by the consent form. Read after
 * mount: the server renders in its own zone.
 */
export function BrowserLocaleInputs() {
  const [browser, setBrowser] = useState<ReturnType<typeof browserLocale>>({});
  useEffect(() => setBrowser(browserLocale()), []);
  return (
    <>
      <input type="hidden" name="timeZone" value={browser.timeZone ?? ""} />
      <input type="hidden" name="locale" value={browser.locale ?? ""} />
    </>
  );
}
