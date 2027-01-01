"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { renewsText } from "@/components/needt3/settings/derive";

import { newDate } from "@/lib/date-utils";
import { openBillingPortal } from "@/lib/needt3/hooks/account";
import {
  CHECKOUT_WATCH_EVERY_MS,
  CHECKOUT_WATCH_FOR_MS,
  usePlan,
} from "@/lib/needt3/hooks/plan";
import { priceStrings } from "@/lib/needt3/pricing";

/** Set when the person leaves for Creem, so coming back says what happened. */
export const SWITCH_MARKER = "needt:yearly-switch";
const MARKER_FOR_MS = 60 * 60_000;

function hasMarker(): boolean {
  try {
    const at = Number(window.sessionStorage.getItem(SWITCH_MARKER));
    return at > 0 && newDate().getTime() - at < MARKER_FOR_MS;
  } catch {
    return false;
  }
}

function setMarker(on: boolean): void {
  try {
    if (on) {
      window.sessionStorage.setItem(SWITCH_MARKER, `${newDate().getTime()}`);
    } else {
      window.sessionStorage.removeItem(SWITCH_MARKER);
    }
  } catch {
    // Storage is blocked: the switch still works, only the "waiting" note goes.
  }
}

export type YearlySwitchView =
  | "offer"
  | "confirm"
  | "opening"
  | "waiting"
  | "done"
  | "past_due"
  | "cancelled"
  | "ended";

/**
 * Monthly Pro to yearly. The switch itself happens on Creem's own page (the
 * portal): Creem gives no preview of the charge, so nothing here states an
 * amount or a date it does not know. The plan changes when the webhook lands.
 */
export function useYearlySwitch() {
  const plan = usePlan();
  const { refetch } = plan;
  const b = plan.data;
  const [step, setStep] = useState<"offer" | "confirm" | "opening">("offer");
  const [left, setLeft] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const going = useRef(false);

  useEffect(() => {
    const back = () => {
      if (!hasMarker()) return;
      going.current = false;
      setStep("offer");
      setLeft(true);
      void refetch();
    };
    back();
    // The back button can restore this page as it was left, mid "opening".
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) back();
    };
    // Some shells open Creem in another window and keep this page.
    const seen = () => {
      if (document.visibilityState === "visible") back();
    };
    window.addEventListener("pageshow", restored);
    document.addEventListener("visibilitychange", seen);
    return () => {
      window.removeEventListener("pageshow", restored);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [refetch]);

  const state = b?.yearlySwitch ?? null;
  const view: YearlySwitchView | null =
    left && b?.kind === "yearly"
      ? "done"
      : state === "offer"
        ? left
          ? "waiting"
          : step
        : state;

  // Read once: a later visit shows the plain yearly plan.
  useEffect(() => {
    if (view === "done") setMarker(false);
  }, [view]);

  // The webhook can be slower than the person coming back.
  useEffect(() => {
    if (view !== "waiting") return;
    const startedAt = newDate().getTime();
    const timer = setInterval(() => {
      if (newDate().getTime() - startedAt > CHECKOUT_WATCH_FOR_MS) {
        clearInterval(timer);
        return;
      }
      void refetch();
    }, CHECKOUT_WATCH_EVERY_MS);
    return () => clearInterval(timer);
  }, [view, refetch]);

  const go = useCallback(async () => {
    if (going.current) return;
    going.current = true;
    setStep("opening");
    setError(null);
    const r = await openBillingPortal();
    if (r.ok) {
      // Only now: looking away while the link is still on its way must not
      // count as coming back, or a failure would be hidden behind "waiting".
      setMarker(true);
    } else {
      going.current = false;
      setError(r.error);
      setStep("confirm");
    }
  }, []);

  const prices = priceStrings();
  const date = (ends: boolean) =>
    renewsText(b?.currentPeriodEnd, newDate(), ends);

  return {
    view,
    error,
    ask: () => setStep("confirm"),
    cancel: () => {
      setError(null);
      setStep("offer");
    },
    dismiss: () => {
      setMarker(false);
      setLeft(false);
    },
    check: () => void refetch(),
    go: () => void go(),
    copy: {
      offer: `Pro yearly is ${prices.yearly} a year, ${prices.yearlyPerMonth} a month. You save ${prices.saveAmount}.`,
      /* Title and text, in the order the person needs them. */
      confirm: [
        [
          "Price",
          `${prices.yearly} a year. You pay ${prices.monthly} a month now.`,
        ],
        ["Renewal", "The yearly plan renews every year until you cancel."],
        ["When you pay", "Right away, once you confirm on Creem's page."],
        [
          "Days already paid",
          "The charge is prorated, so the part of this month you paid for is taken into account.",
        ],
        [
          "Check on Creem's page",
          "We can't show the exact charge or your next renewal date here. Leaving without confirming changes nothing.",
        ],
      ] as const,
      waiting:
        "If you confirmed the switch on Creem, it can take a minute to show here.",
      done: `You're on Pro yearly${date(false) ? `. It ${date(false)}.` : "."}`,
      past_due: "Pay the failed charge first. Then you can switch to yearly.",
      cancelled: `Your plan ${date(true) || "is set to end"}. To switch to yearly, resume it in billing first.`,
      ended: `Your plan ${date(true) || "is set to end"}. You can choose yearly after that.`,
    },
  };
}
