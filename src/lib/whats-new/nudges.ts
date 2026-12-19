/**
 * Which feature pop-ups may be offered to one person now, and how. Pure: the
 * clock, the settings and what is stored about each feature come in as
 * arguments; the shared coordinator (`pickPopup`) then applies the cap and the
 * quiet rules to what this lets through.
 *
 * A feature is offered when it is:
 * - new: never shown, or
 * - snoozed and the time has come ("Remind me" menu), or
 * - skipped (the light dismiss), the person wants a reminder, and a week has
 *   passed. One reminder, never a second.
 * Never when muted ("Don't remind me"), acted on (the primary button), or in a
 * kind the person turned off. "Never" in How often turns the whole list off.
 */
import { newDate } from "@/lib/date-utils";

import {
  CATEGORY_PREF,
  FEATURE_POPUPS,
  type FeaturePopupDef,
  REMIND_DAYS,
  type RemindChoice,
  SKIPPED_REMINDER_MS,
  type WhatsNewPrefs,
} from "./features";

export interface NudgeState {
  slug: string;
  snoozedUntil: Date | null;
  muted: boolean;
  skippedAt: Date | null;
  remindedAt: Date | null;
  actedAt: Date | null;
}

export type OfferReason = "new" | "snoozed" | "reminder";

export interface FeatureOffer {
  feature: FeaturePopupDef;
  delivery: "popup" | "notification";
  reason: OfferReason;
}

export function featureOffers(input: {
  prefs: WhatsNewPrefs;
  states: ReadonlyMap<string, NudgeState>;
  /** Slugs that have been shown at least once. */
  shown: ReadonlySet<string>;
  now: Date;
}): FeatureOffer[] {
  const { prefs, states, shown, now } = input;
  if (prefs.whatsNewFrequency === "never") return [];
  const nowMs = now.getTime();
  const offers: FeatureOffer[] = [];
  for (const feature of FEATURE_POPUPS) {
    const mode = prefs[CATEGORY_PREF[feature.category]];
    if (mode === "off") continue;
    const delivery = mode === "notification" ? "notification" : "popup";
    const state = states.get(feature.slug);
    if (state?.muted || state?.actedAt) continue;
    if (state?.snoozedUntil) {
      if (state.snoozedUntil.getTime() > nowMs) continue;
      offers.push({ feature, delivery, reason: "snoozed" });
      continue;
    }
    if (!shown.has(feature.slug)) {
      offers.push({ feature, delivery, reason: "new" });
      continue;
    }
    if (
      prefs.whatsNewRemindSkipped &&
      state?.skippedAt &&
      !state.remindedAt &&
      nowMs - state.skippedAt.getTime() >= SKIPPED_REMINDER_MS
    ) {
      offers.push({ feature, delivery, reason: "reminder" });
    }
  }
  return offers;
}

/** When a "Remind me" choice comes due: that many days after `now`. */
export function snoozeUntil(choice: RemindChoice, now: Date): Date {
  return newDate(now.getTime() + REMIND_DAYS[choice] * 24 * 60 * 60 * 1000);
}
