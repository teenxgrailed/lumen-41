"use client";

import { useEffect, useRef } from "react";

import { usePathname } from "next/navigation";

import { newDate } from "@/lib/date-utils";
import { useSettings } from "@/lib/needt3/hooks/settings";
import {
  LAST_SCREEN_PREF,
  type LastScreen,
  normalizeLastScreen,
  rememberablePath,
} from "@/lib/needt3/start-screen";

/** How long a screen has to stay before it is sent to the server. */
const SAVE_DELAY_MS = 1500;

const storageKey = (userId: string) => `needt:last-screen:${userId}`;

interface Stored extends LastScreen {
  /** The server has this one. */
  synced: boolean;
}

function readStored(userId: string): Stored | null {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { synced?: unknown };
    const screen = normalizeLastScreen(parsed);
    return screen ? { ...screen, synced: parsed.synced === true } : null;
  } catch {
    return null;
  }
}

function writeStored(userId: string, value: Stored) {
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(value));
  } catch {
    // Storage full or blocked: the server copy still works.
  }
}

/** One quiet write; `keepalive` lets it finish while the page closes. */
function sendToServer(path: string): Promise<boolean> {
  return fetch("/api/user-settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefs: { [LAST_SCREEN_PREF]: { path } } }),
    keepalive: true,
  }).then(
    (res) => res.ok,
    () => false
  );
}

/**
 * Remembers the app screen the person is on, so the next open can start there
 * (`UserSettings.prefs.lastScreen`, read by `src/app/page.tsx`). Every change
 * lands in localStorage at once; the server copy follows after a short pause
 * and again when the tab is hidden or closed, which is how a second device
 * finds it. A write that did not reach the server (offline, closed too fast)
 * goes out on the next open. Only the screens `rememberablePath` allows are
 * kept: never auth, onboarding, settings or one-off flows.
 */
export function LastScreenTracker() {
  const pathname = usePathname();
  const userId = useSettings().data?.userId;
  const pending = useRef<string | null>(null);
  const timer = useRef<number | null>(null);
  /** The last screen worth remembering the person was on, in this tab. */
  const current = useRef<string | null>(null);
  const sentAt = useRef(0);

  const flush = (id: string) => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    const path = pending.current;
    if (!path) return;
    pending.current = null;
    sentAt.current = newDate().getTime();
    void sendToServer(path).then((ok) => {
      const stored = readStored(id);
      if (ok && stored && stored.path === path)
        writeStored(id, { ...stored, synced: true });
    });
  };

  // A write the last visit never got to send.
  useEffect(() => {
    if (!userId) return;
    const stored = readStored(userId);
    if (stored && !stored.synced) {
      pending.current = stored.path;
      flush(userId);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    // The query is read from the address bar: `usePathname` moves with it on a
    // screen change, and a change of query alone is caught when the tab is left.
    const path = rememberablePath(pathname, window.location.search);
    if (!path) return;
    current.current = path;
    const stored = readStored(userId);
    if (stored && stored.path === path && stored.synced) {
      // Same screen again: the time still moves, the server hears of it
      // when the tab is left.
      writeStored(userId, { ...stored, at: newDate().getTime() });
      return;
    }
    writeStored(userId, { path, at: newDate().getTime(), synced: false });
    pending.current = path;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => flush(userId), SAVE_DELAY_MS);
  }, [pathname, userId]);

  useEffect(() => {
    if (!userId) return undefined;
    // Leaving is what the 8 hours count from, so the screen goes out again
    // even when the server already has it. visibilitychange and pagehide both
    // fire on a close: one write is enough.
    const leave = () => {
      if (document.visibilityState !== "hidden") return;
      const here = rememberablePath(
        window.location.pathname,
        window.location.search
      );
      if (here) current.current = here;
      if (!current.current) return;
      if (newDate().getTime() - sentAt.current < 1000) return;
      writeStored(userId, {
        path: current.current,
        at: newDate().getTime(),
        synced: false,
      });
      pending.current = current.current;
      flush(userId);
    };
    document.addEventListener("visibilitychange", leave);
    window.addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("visibilitychange", leave);
      window.removeEventListener("pagehide", leave);
    };
  }, [userId]);

  return null;
}
