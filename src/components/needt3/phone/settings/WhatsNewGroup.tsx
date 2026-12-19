"use client";

import { useWhatsNewSettings } from "@/lib/needt3/hooks/whats-new-prefs";
import {
  CATEGORY_LABEL,
  CATEGORY_PREF,
  FEATURE_CATEGORIES,
  FEATURE_FREQUENCIES,
  FEATURE_MODES,
  FREQUENCY_LABEL,
  type FeatureFrequency,
  type FeatureMode,
  MODE_LABEL,
} from "@/lib/whats-new/features";

import { useMark } from "../../settings/SettingsContext";
import { PsGroup, PsPick, PsRow, PsSwitch } from "./parts";

/**
 * Settings, Notifications, What's new, on the phone: the same choices as the
 * desktop group (`ProductUpdatesGroup`), a picker per row. Behind
 * `whats_new_v2`; the phone has no "Show what's new" switch of its own.
 */
export function PhoneWhatsNewGroup() {
  const mark = useMark();
  const { loaded, v2, prefs, save } = useWhatsNewSettings(mark);
  if (!loaded || !v2) return null;
  return (
    <PsGroup
      title="What's new"
      hint="Plan limits and a trial about to end still tell you."
    >
      {FEATURE_CATEGORIES.map((category) => {
        const key = CATEGORY_PREF[category] as
          | "whatsNewFeatures"
          | "whatsNewTips"
          | "whatsNewIntegrations";
        return (
          <PsPick
            key={category}
            title={CATEGORY_LABEL[category]}
            value={prefs[key]}
            options={FEATURE_MODES.map((m) => [m, MODE_LABEL[m]] as const)}
            onChange={(value) => save({ [key]: value as FeatureMode })}
            data={{ "data-ps-whatsnew": category }}
          />
        );
      })}
      <PsPick
        title="How often"
        value={prefs.whatsNewFrequency}
        options={FEATURE_FREQUENCIES.map(
          (f) => [f, FREQUENCY_LABEL[f].long] as const
        )}
        onChange={(value) =>
          save({ whatsNewFrequency: value as FeatureFrequency })
        }
        data={{ "data-ps-whatsnew": "frequency" }}
      />
      <PsRow
        title="Remind me about features I skipped"
        desc="One quiet reminder, a week later."
        control={
          <PsSwitch
            label="Remind me about features I skipped"
            on={prefs.whatsNewRemindSkipped}
            onChange={(next) => save({ whatsNewRemindSkipped: next })}
          />
        }
      />
    </PsGroup>
  );
}
