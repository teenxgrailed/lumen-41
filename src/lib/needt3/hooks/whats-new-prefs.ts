"use client";

import { useCallback, useEffect, useState } from "react";

import {
  WHATS_NEW_DEFAULTS,
  type WhatsNewPrefs,
  whatsNewPrefsFrom,
} from "@/lib/whats-new/features";

interface PopupSettings {
  productUpdates: boolean;
  whatsNewV2: boolean;
  whatsNew: WhatsNewPrefs;
}

/**
 * Settings, Notifications, What's new: how each kind of news arrives, how
 * often, and the reminder about skipped features (`/api/popups/settings`).
 * `null` until the first answer; `v2` is false while `whats_new_v2` is off,
 * and then the single "Show what's new" switch stays instead.
 */
export function useWhatsNewSettings(onSaved?: () => void) {
  const [state, setState] = useState<PopupSettings | null>(null);

  useEffect(() => {
    let alive = true;
    try {
      void Promise.resolve(fetch("/api/popups/settings"))
        .then((res) => (res && res.ok ? res.json() : null))
        .then((data: Partial<PopupSettings> | null) => {
          if (alive && data)
            setState({
              productUpdates: data.productUpdates ?? true,
              whatsNewV2: data.whatsNewV2 === true,
              whatsNew: whatsNewPrefsFrom(data.whatsNew),
            });
        })
        .catch(() => undefined);
    } catch {
      /* No network layer (a test, a preview): the group stays hidden. */
    }
    return () => {
      alive = false;
    };
  }, []);

  const save = useCallback(
    (patch: Partial<WhatsNewPrefs> & { productUpdates?: boolean }) => {
      setState((s) =>
        s
          ? {
              ...s,
              productUpdates: patch.productUpdates ?? s.productUpdates,
              whatsNew: { ...s.whatsNew, ...patch },
            }
          : s
      );
      void fetch("/api/popups/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: Partial<PopupSettings> | null) => {
          if (!data) return;
          setState({
            productUpdates: data.productUpdates ?? true,
            whatsNewV2: data.whatsNewV2 === true,
            whatsNew: whatsNewPrefsFrom(data.whatsNew),
          });
          onSaved?.();
        })
        .catch(() => undefined);
    },
    [onSaved]
  );

  return {
    loaded: state !== null,
    v2: state?.whatsNewV2 === true,
    productUpdates: state?.productUpdates ?? true,
    prefs: state?.whatsNew ?? WHATS_NEW_DEFAULTS,
    save,
  };
}
