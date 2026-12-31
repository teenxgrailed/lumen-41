"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useRouter } from "next/navigation";

import { logger } from "@/lib/logger";
import { usePlan } from "@/lib/needt3/hooks/plan";
import { showsStudentPrices } from "@/lib/needt3/student-prices";
import { LIMIT_HIT_EVENT, type LimitHitDetail } from "@/lib/popups/client";
import type { PopupLimit, PopupView } from "@/lib/popups/types";
import { useStoreDistribution } from "@/lib/use-store-distribution";
import { getAppVersion } from "@/lib/version";
import type { RemindChoice } from "@/lib/whats-new/features";

import { useNeedt3Ui } from "@/store/needt3-ui";

import { openPaywall } from "../paywall/store";
import { type PlanPick, PopupContent } from "./PopupContent";
import {
  canShowPopup,
  markPopupShown,
  popupContext,
  popupPlatform,
} from "./gate";

const LOG_SOURCE = "PopupHost";

/** The first look waits for the app to settle after load. */
const FIRST_CHECK_MS = 5_000;
/** A check that found the app busy tries again, a few times. */
const RETRY_MS = 30_000;
const MAX_TRIES = 6;
/**
 * An app left open looks again when the person comes back to it, at most this
 * often: a trial can come to its last days without a single page load.
 */
const RECHECK_MS = 6 * 60 * 60 * 1000;
/** The exit animation of the sheet. */
const EXIT_MS = 220;

type PopupEvent = "shown" | "dismiss" | "click" | "release" | "snooze" | "mute";

/** How often a popup that waits (a dialog, focus) looks whether it may show. */
const PENDING_POLL_MS = 1_000;

async function sendEvent(id: string, event: PopupEvent, remind?: RemindChoice) {
  try {
    await fetch(`/api/popups/${encodeURIComponent(id)}/event`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(remind ? { event, in: remind } : { event }),
      keepalive: true,
    });
  } catch (error) {
    logger.warn(
      "Could not report a popup event",
      { error: error instanceof Error ? error.message : "Unknown error" },
      LOG_SOURCE
    );
  }
}

async function fetchNext(limit: PopupLimit | null): Promise<PopupView | null> {
  const ctx = popupContext();
  const q = new URLSearchParams({
    platform: popupPlatform(),
    appVersion: getAppVersion(),
    onboarding: ctx.inOnboarding ? "1" : "0",
    focus: ctx.inFocus ? "1" : "0",
    dialog: ctx.dialogOpen ? "1" : "0",
    session: ctx.shownThisSession ? "1" : "0",
  });
  if (limit) q.set("limit", limit);
  try {
    const res = await fetch(`/api/popups/next?${q}`, { cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { popup: PopupView | null };
    return body.popup ?? null;
  } catch {
    return null;
  }
}

/**
 * Mounted once in the permanent hosts. Two ways in, one set of rules (the
 * server's `pickPopup`) and one style (`PopupContent` draws What's new or the
 * upsell, desktop or phone):
 * - a quiet check a few seconds after load, and again when the person comes
 *   back to an app left open for hours (announcements, a trial ending);
 * - a limit hit, reported by `reportLimitHit(limit)`, shown at once.
 */
export function PopupHost() {
  const router = useRouter();
  const store = useStoreDistribution();
  const { data: plan } = usePlan();
  const student = showsStudentPrices(plan);
  const lifetimeOpen = plan?.lifetimeAvailable !== false;
  const trialEligible = plan?.trialEligible === true;

  const [popup, setPopup] = useState<PopupView | null>(null);
  const [open, setOpen] = useState(false);
  const busy = useRef(false);
  /**
   * A popup the server already claimed (it wrote the show in /next) that
   * could not be drawn yet: a dialog opened or focus started while the answer
   * was in flight. It is drawn as soon as the page is free again; if the page
   * closes first, the claim is released so the moment is not used up unseen.
   */
  const [pending, setPending] = useState<PopupView | null>(null);
  const pendingRef = useRef<PopupView | null>(null);
  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);
  const leaving = useRef<number | null>(null);

  const show = useCallback((next: PopupView) => {
    setPending(null);
    markPopupShown();
    setPopup(next);
    setOpen(true);
    void sendEvent(next.id, "shown");
  }, []);

  const close = useCallback(
    (event: "dismiss" | "click" | "snooze" | "mute", remind?: RemindChoice) => {
      setOpen(false);
      setPopup((current) => {
        if (current) void sendEvent(current.id, event, remind);
        return current;
      });
      if (leaving.current) window.clearTimeout(leaving.current);
      leaving.current = window.setTimeout(() => setPopup(null), EXIT_MS);
    },
    []
  );

  const check = useCallback(
    async (limit: PopupLimit | null) => {
      // Automated browsers (e2e, visual baselines) never get a popup, like
      // the feedback prompt and the app-icon nudge.
      if (typeof navigator !== "undefined" && navigator.webdriver) return false;
      if (busy.current || pendingRef.current || !canShowPopup()) return false;
      busy.current = true;
      try {
        const next = await fetchNext(limit);
        if (!next) return false;
        // The page may have opened a dialog while the answer was in flight:
        // keep the claimed popup and draw it when the page is free again.
        if (canShowPopup()) show(next);
        else setPending(next);
        return true;
      } finally {
        busy.current = false;
      }
    },
    [show]
  );

  // The quiet check: once after load, retried while the app is busy.
  useEffect(() => {
    let tries = 0;
    let timer: number | undefined;
    let stopped = false;
    let started = Date.now();
    const run = async () => {
      if (stopped) return;
      tries += 1;
      if (canShowPopup()) {
        await check(null);
        return;
      }
      if (tries < MAX_TRIES) timer = window.setTimeout(run, RETRY_MS);
    };
    timer = window.setTimeout(run, FIRST_CHECK_MS);
    const onBack = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - started < RECHECK_MS) return;
      started = Date.now();
      tries = 0;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(run, FIRST_CHECK_MS);
    };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
      if (timer) window.clearTimeout(timer);
    };
  }, [check]);

  // A limit hit: shown immediately, no waiting.
  useEffect(() => {
    const onHit = (event: Event) => {
      const limit = (event as CustomEvent<LimitHitDetail>).detail?.limit;
      if (limit) void check(limit);
    };
    window.addEventListener(LIMIT_HIT_EVENT, onHit);
    return () => window.removeEventListener(LIMIT_HIT_EVENT, onHit);
  }, [check]);

  // A waiting popup: drawn the moment nothing else is in the way.
  useEffect(() => {
    if (!pending) return;
    const id = window.setInterval(() => {
      if (canShowPopup()) show(pending);
    }, PENDING_POLL_MS);
    return () => window.clearInterval(id);
  }, [pending, show]);

  // The page closes with a popup still waiting: give the slot back.
  useEffect(() => {
    if (!pending) return;
    const release = () => void sendEvent(pending.id, "release");
    window.addEventListener("pagehide", release);
    return () => window.removeEventListener("pagehide", release);
  }, [pending]);

  useEffect(
    () => () => {
      if (leaving.current) window.clearTimeout(leaving.current);
    },
    []
  );

  if (!popup) return null;

  const onPrimary = () => {
    const cta = popup.primary;
    close("click");
    if (!cta) return;
    if (cta.action === "paywall") openPaywall({ feature: popup.feature });
    else if (cta.action === "ask") useNeedt3Ui.getState().setAskOpen(true);
    else if (cta.href) router.push(cta.href);
  };

  const onPlans = (pick: PlanPick) => {
    close("click");
    openPaywall({ cycle: pick, feature: popup.feature });
  };

  return (
    <PopupContent
      popup={popup}
      open={open}
      store={store}
      lifetimeOpen={lifetimeOpen}
      trialEligible={trialEligible}
      student={student}
      onDismiss={() => close("dismiss")}
      onRemind={(choice) => close("snooze", choice)}
      onMute={() => close("mute")}
      onPrimary={onPrimary}
      onPlans={onPlans}
    />
  );
}
