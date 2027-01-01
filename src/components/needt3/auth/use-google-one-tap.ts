"use client";

/* GOOGLE ONE TAP on the sign-in screens. Google's own prompt floats over the
   page and hands back an ID token; the host trades it for a session through
   the `google-onetap` NextAuth provider (src/lib/auth/google-one-tap.ts). The
   script is loaded only when the server says Google is configured, so a
   deployment without Google never contacts accounts.google.com, and only after
   the visitor accepted the cookie banner: the script sets a cookie of its own
   (`g_state`, 180 days) as soon as it runs. "Continue with Google" does not
   need it. */
import * as React from "react";

import { CONSENT_CHANGED_EVENT, readConsent } from "@/lib/cookie-consent";
import { logger } from "@/lib/logger";

const LOG_SOURCE = "needt3-google-one-tap";

/** The public client id, or null when Google sign-in is not configured. */
export const GOOGLE_CLIENT_ENDPOINT = "/api/auth/google-client";
export const GSI_SCRIPT_URL = "https://accounts.google.com/gsi/client";
const GSI_SCRIPT_ID = "google-gsi-client";

interface GsiId {
  initialize(options: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    nonce?: string;
    use_fedcm_for_prompt?: boolean;
    itp_support?: boolean;
  }): void;
  prompt(): void;
  cancel(): void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GsiId } };
  }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The configured client id and this browser's nonce (the server also leaves
 * it in a signed cookie), or null when Google is not configured or the
 * question cannot be had.
 */
export async function fetchGoogleOneTapConfig(): Promise<{
  clientId: string;
  nonce: string;
} | null> {
  try {
    const response = await fetch(GOOGLE_CLIENT_ENDPOINT, {
      cache: "no-store",
    });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      clientId?: unknown;
      nonce?: unknown;
    };
    return typeof data.clientId === "string" &&
      data.clientId &&
      typeof data.nonce === "string" &&
      data.nonce
      ? { clientId: data.clientId, nonce: data.nonce }
      : null;
  } catch (e) {
    void logger.warn(
      "Could not read the Google client id",
      { error: message(e) },
      LOG_SOURCE
    );
    return null;
  }
}

/** Adds Google's loader once; resolves when it has run. */
export function loadGsiScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve();
    const existing = document.getElementById(GSI_SCRIPT_ID);
    const script =
      (existing as HTMLScriptElement | null) ??
      Object.assign(document.createElement("script"), {
        id: GSI_SCRIPT_ID,
        src: GSI_SCRIPT_URL,
        async: true,
        defer: true,
      });
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener("error", () => reject(new Error("gsi blocked")), {
      once: true,
    });
    if (!existing) document.head.appendChild(script);
  });
}

const onConsent = (changed: () => void) => {
  window.addEventListener(CONSENT_CHANGED_EVENT, changed);
  return () => window.removeEventListener(CONSENT_CHANGED_EVENT, changed);
};
/** False on the server and before a choice. */
const useAccepted = () =>
  React.useSyncExternalStore(
    onConsent,
    () => readConsent() === "accepted",
    () => false
  );

/**
 * Shows the One Tap prompt when Google is configured, `enabled`, and the
 * visitor accepted cookies, on this page or before. The
 * callback gets the ID token Google returns; it is not trusted until the
 * server has verified it.
 */
export function useGoogleOneTap({
  enabled,
  onCredential,
}: {
  enabled: boolean;
  onCredential: (credential: string) => void;
}) {
  const accepted = useAccepted();
  const handler = React.useRef(onCredential);
  React.useEffect(() => {
    handler.current = onCredential;
  }, [onCredential]);

  React.useEffect(() => {
    if (!enabled || !accepted) return;
    let cancelled = false;
    void (async () => {
      /* Is Google configured at all? Nothing is loaded from Google if not. */
      if (!(await fetchGoogleOneTapConfig()) || cancelled) return;
      try {
        await loadGsiScript();
      } catch (e) {
        void logger.warn(
          "Google One Tap could not load",
          { error: message(e) },
          LOG_SOURCE
        );
        return;
      }
      if (cancelled) return;
      /* The nonce (and its cookie) is asked for again right before
         prompt(), so a slow script load or another tab cannot leave this
         prompt holding a stale one. */
      const config = await fetchGoogleOneTapConfig();
      if (!config || cancelled) return;
      const gsi = window.google?.accounts?.id;
      if (!gsi || cancelled) return;
      gsi.initialize({
        client_id: config.clientId,
        nonce: config.nonce,
        callback: ({ credential }) => {
          if (credential) handler.current(credential);
        },
        auto_select: false,
        cancel_on_tap_outside: false,
        use_fedcm_for_prompt: true,
        itp_support: true,
      });
      gsi.prompt();
    })();
    return () => {
      cancelled = true;
      window.google?.accounts?.id?.cancel();
    };
  }, [enabled, accepted]);
}
