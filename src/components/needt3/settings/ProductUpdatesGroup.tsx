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

import { Segmented, Switch } from "../ds";
import { useMark } from "./SettingsContext";
import { SGroup, SRow, V3Switch } from "./kit";

/**
 * Settings, Notifications, What's new: the in-app news about features. Off
 * hides those only. A plan limit that blocks an action, and a trial about to
 * end, still get their one popup.
 *
 * Behind `whats_new_v2`: until it is on, the one "Show what's new" switch.
 * With it on, each kind (Features, Tips, Integrations) is a pop-up, a
 * notification in the corner, or off; How often is every feature, a weekly
 * digest or never; and one switch asks for a quiet reminder about what was
 * skipped.
 */
export function ProductUpdatesGroup() {
  const mark = useMark();
  const { loaded, v2, productUpdates, prefs, save } = useWhatsNewSettings(mark);

  if (!loaded) return null;
  if (!v2) {
    return (
      <SGroup
        title="Product updates"
        hint="Plan limits and a trial about to end still tell you."
      >
        <SRow
          title="Show what's new"
          desc="An occasional popup about new features and tips."
        >
          <V3Switch
            label="Show what's new"
            checked={productUpdates}
            onChange={(next) => save({ productUpdates: next })}
          />
        </SRow>
      </SGroup>
    );
  }
  return (
    <SGroup
      title="What's new"
      hint="Plan limits and a trial about to end still tell you."
    >
      {FEATURE_CATEGORIES.map((category) => {
        const key = CATEGORY_PREF[category] as
          | "whatsNewFeatures"
          | "whatsNewTips"
          | "whatsNewIntegrations";
        return (
          <SRow key={category} title={CATEGORY_LABEL[category]}>
            <Segmented
              aria-label={`${CATEGORY_LABEL[category]}: how it arrives`}
              size="sm"
              items={FEATURE_MODES.map((mode) => ({
                value: mode,
                label: MODE_LABEL[mode],
              }))}
              value={prefs[key]}
              onChange={(value) => save({ [key]: value as FeatureMode })}
            />
          </SRow>
        );
      })}
      <SRow title="How often">
        <Segmented
          aria-label="How often"
          size="sm"
          items={FEATURE_FREQUENCIES.map((f) => ({
            value: f,
            label: FREQUENCY_LABEL[f].long,
          }))}
          value={prefs.whatsNewFrequency}
          onChange={(value) =>
            save({ whatsNewFrequency: value as FeatureFrequency })
          }
        />
      </SRow>
      <SRow
        title="Remind me about features I skipped"
        desc="One quiet reminder, a week later."
      >
        <Switch
          size="sm"
          data-wn-ink=""
          aria-label="Remind me about features I skipped"
          checked={prefs.whatsNewRemindSkipped}
          onChange={(next) => save({ whatsNewRemindSkipped: next })}
        />
      </SRow>
    </SGroup>
  );
}
