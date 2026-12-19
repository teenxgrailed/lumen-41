import {
  FEATURE_POPUPS,
  SKIPPED_REMINDER_MS,
  WHATS_NEW_DEFAULTS,
  type WhatsNewPrefs,
  featureBySlug,
  whatsNewPrefsFrom,
} from "../features";
import { type NudgeState, featureOffers, snoozeUntil } from "../nudges";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-19T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);

const prefs = (over: Partial<WhatsNewPrefs> = {}): WhatsNewPrefs => ({
  ...WHATS_NEW_DEFAULTS,
  ...over,
});

const state = (slug: string, over: Partial<NudgeState> = {}): NudgeState => ({
  slug,
  snoozedUntil: null,
  muted: false,
  skippedAt: null,
  remindedAt: null,
  actedAt: null,
  ...over,
});

function offers(
  p: WhatsNewPrefs,
  states: NudgeState[] = [],
  shown: string[] = []
) {
  return featureOffers({
    prefs: p,
    states: new Map(states.map((s) => [s.slug, s])),
    shown: new Set(shown),
    now: NOW,
  });
}

describe("the registry", () => {
  it("has twelve features with unique slugs, a real action each, and a notification line", () => {
    expect(FEATURE_POPUPS).toHaveLength(12);
    expect(new Set(FEATURE_POPUPS.map((f) => f.slug)).size).toBe(12);
    for (const f of FEATURE_POPUPS) {
      expect(f.primary.href || f.primary.action).toBeTruthy();
      if (f.primary.href) expect(f.primary.href).toMatch(/^\/[a-z]/);
      expect(f.notification.action.length).toBeGreaterThan(0);
    }
    expect(featureBySlug("habits")?.title).toBe("Habits that fit your day");
    expect(featureBySlug("nope")).toBeNull();
  });
});

describe("featureOffers", () => {
  it("offers every never-shown feature, in registry order, as the category mode says", () => {
    const list = offers(prefs());
    expect(list.map((o) => o.feature.slug)).toEqual(
      FEATURE_POPUPS.map((f) => f.slug)
    );
    const habits = list.find((o) => o.feature.slug === "habits");
    const mcp = list.find((o) => o.feature.slug === "mcp");
    const sounds = list.find((o) => o.feature.slug === "focus-sounds");
    expect(habits?.delivery).toBe("popup");
    expect(mcp?.delivery).toBe("notification");
    expect(sounds?.delivery).toBe("notification");
    expect(list.every((o) => o.reason === "new")).toBe(true);
  });

  it("offers nothing when How often is Never", () => {
    expect(offers(prefs({ whatsNewFrequency: "never" }))).toEqual([]);
  });

  it("skips a whole category that is Off", () => {
    const list = offers(prefs({ whatsNewIntegrations: "off" }));
    expect(list.some((o) => o.feature.category === "integrations")).toBe(false);
    expect(list.some((o) => o.feature.category === "features")).toBe(true);
  });

  it("does not offer a shown feature again, nor a muted or acted one", () => {
    const list = offers(
      prefs(),
      [
        state("calendar-sync", { muted: true }),
        state("daily-agent", { actedAt: ago(DAY) }),
      ],
      ["habits"]
    );
    const slugs = list.map((o) => o.feature.slug);
    expect(slugs).not.toContain("habits");
    expect(slugs).not.toContain("calendar-sync");
    expect(slugs).not.toContain("daily-agent");
    expect(slugs).toContain("idea-cards");
  });

  it("holds a snoozed feature until its time, then offers it as snoozed", () => {
    const waiting = offers(
      prefs(),
      [state("habits", { snoozedUntil: new Date(NOW.getTime() + DAY) })],
      ["habits"]
    );
    expect(waiting.map((o) => o.feature.slug)).not.toContain("habits");
    const due = offers(
      prefs(),
      [state("habits", { snoozedUntil: ago(1000) })],
      ["habits"]
    );
    expect(due.find((o) => o.feature.slug === "habits")?.reason).toBe(
      "snoozed"
    );
  });

  it("reminds about a skipped feature once, a week later, only if asked", () => {
    const shown = ["habits"];
    const young = offers(
      prefs(),
      [state("habits", { skippedAt: ago(SKIPPED_REMINDER_MS - 1000) })],
      shown
    );
    expect(young.map((o) => o.feature.slug)).not.toContain("habits");
    const old = offers(
      prefs(),
      [state("habits", { skippedAt: ago(SKIPPED_REMINDER_MS + 1000) })],
      shown
    );
    expect(old.find((o) => o.feature.slug === "habits")?.reason).toBe(
      "reminder"
    );
    const reminded = offers(
      prefs(),
      [
        state("habits", {
          skippedAt: ago(20 * DAY),
          remindedAt: ago(10 * DAY),
        }),
      ],
      shown
    );
    expect(reminded.map((o) => o.feature.slug)).not.toContain("habits");
    const off = offers(
      prefs({ whatsNewRemindSkipped: false }),
      [state("habits", { skippedAt: ago(20 * DAY) })],
      shown
    );
    expect(off.map((o) => o.feature.slug)).not.toContain("habits");
  });
});

describe("snoozeUntil", () => {
  it("adds the days the menu names", () => {
    expect(snoozeUntil("tomorrow", NOW).getTime() - NOW.getTime()).toBe(DAY);
    expect(snoozeUntil("3d", NOW).getTime() - NOW.getTime()).toBe(3 * DAY);
    expect(snoozeUntil("week", NOW).getTime() - NOW.getTime()).toBe(7 * DAY);
  });
});

describe("whatsNewPrefsFrom", () => {
  it("falls back to the defaults for anything odd", () => {
    expect(whatsNewPrefsFrom(null)).toEqual(WHATS_NEW_DEFAULTS);
    expect(
      whatsNewPrefsFrom({
        whatsNewFeatures: "banana",
        whatsNewFrequency: "weekly",
        whatsNewRemindSkipped: false,
      })
    ).toEqual({
      ...WHATS_NEW_DEFAULTS,
      whatsNewFrequency: "weekly",
      whatsNewRemindSkipped: false,
    });
  });
});
