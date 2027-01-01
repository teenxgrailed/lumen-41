"use client";

import { type PropsWithChildren, useEffect, useState } from "react";

import { V3_FONT_CLASSES } from "@/lib/needt3/fonts";

/* The server cannot know the device's theme and sends light. This runs as the
   browser reads it, before the first paint, so a dark phone never shows the
   light card while the scripts are still on their way. */
const DARK_BOOT = `try{if(matchMedia("(prefers-color-scheme: dark)").matches)document.currentScript.parentElement.setAttribute("data-theme","dark")}catch(e){}`;

/* No stylesheet here. The app's frame uses this scope too (EmailVerificationGate)
   and has the whole v3-entry.css; a second copy there would load after it and
   win over its overrides. Pages outside the frame import auth-entry.css. */

/**
 * The `.needt-v3` scope for a screen that renders without the signed-in frame
 * (sign-in is visible to people who have no session, so `V3Root` is not there).
 * Follows the operating system's light / dark; there is no stored choice yet.
 */
export function AuthScope({ children }: PropsWithChildren) {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setDark(mq.matches);
    const read = (e: MediaQueryListEvent) => setDark(e.matches);
    mq.addEventListener("change", read);
    return () => mq.removeEventListener("change", read);
  }, []);
  return (
    <div
      className={`needt-v3 ${V3_FONT_CLASSES} fixed inset-0 min-h-0 overflow-hidden`}
      data-theme={dark ? "dark" : "light"}
      style={{
        background: "var(--background)",
        color: "var(--text-primary)",
        font: "var(--type-ui)",
      }}
      suppressHydrationWarning
    >
      <script dangerouslySetInnerHTML={{ __html: DARK_BOOT }} />
      {children}
    </div>
  );
}
