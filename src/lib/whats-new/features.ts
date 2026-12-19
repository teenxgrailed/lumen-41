/**
 * The feature pop-ups ("What's new" v2): what each one says and where its
 * button goes, and the person's settings for how they arrive. Client-safe (no
 * Prisma, no server code): the server picks from this list, the client draws
 * from it. The pictures live in `components/needt3/whatsnew/art`, by slug.
 *
 * Design: ~/whatsnew-popups (owner approved 19.12.26).
 */
import { z } from "zod";

import type { PopupAction } from "@/lib/popups/types";

export const FEATURE_CATEGORIES = ["features", "tips", "integrations"] as const;
export type FeatureCategory = (typeof FEATURE_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<FeatureCategory, string> = {
  features: "Features",
  tips: "Tips",
  integrations: "Integrations",
};

/** How one kind of news arrives. */
export const FEATURE_MODES = ["popup", "notification", "off"] as const;
export type FeatureMode = (typeof FEATURE_MODES)[number];

export const MODE_LABEL: Record<FeatureMode, string> = {
  popup: "Pop-up",
  notification: "Notification",
  off: "Off",
};

/** How often news arrives: each as it ships, one a week, or never. */
export const FEATURE_FREQUENCIES = ["every", "weekly", "never"] as const;
export type FeatureFrequency = (typeof FEATURE_FREQUENCIES)[number];

export const FREQUENCY_LABEL: Record<
  FeatureFrequency,
  { long: string; short: string }
> = {
  every: { long: "Every feature", short: "Every one" },
  weekly: { long: "Weekly digest", short: "Weekly" },
  never: { long: "Never", short: "Never" },
};

/** The one-a-week pace of the digest. */
export const WEEKLY_PACE_MS = 7 * 24 * 60 * 60 * 1000;
/** How long a skipped feature waits before its one reminder. */
export const SKIPPED_REMINDER_MS = 7 * 24 * 60 * 60 * 1000;

/** The "Remind me" menu, in the order it is drawn. */
export const REMIND_CHOICES = ["tomorrow", "3d", "week"] as const;
export type RemindChoice = (typeof REMIND_CHOICES)[number];
export const REMIND_LABEL: Record<RemindChoice, string> = {
  tomorrow: "Tomorrow",
  "3d": "In 3 days",
  week: "Next week",
};
export const REMIND_DAYS: Record<RemindChoice, number> = {
  tomorrow: 1,
  "3d": 3,
  week: 7,
};

/** The icon of the corner card's plate: a Lucide name, or a brand mark. */
export type FeatureIcon =
  | "repeat"
  | "refresh"
  | "sun"
  | "bulb"
  | "plug"
  | "braces"
  | "grid"
  | "alert"
  | "mail"
  | "sparkles"
  | "headphones"
  | "brand:telegram";

export interface FeaturePopupDef {
  slug: string;
  category: FeatureCategory;
  title: string;
  /** One line under the title. */
  line: string;
  /** The real action: a same-origin path, or an in-app action. */
  primary: { label: string; href?: string; action?: PopupAction };
  /** The light dismiss. */
  secondary: "Later" | "Not now";
  /** The same news as a corner card. */
  notification: {
    title: string;
    note: string;
    action: string;
    icon: FeatureIcon;
    tone: "accent" | "risk";
  };
}

/** In the order they are offered (the first not yet seen goes first). */
export const FEATURE_POPUPS: readonly FeaturePopupDef[] = [
  {
    slug: "habits",
    category: "features",
    title: "Habits that fit your day",
    line: "Needt places habits around your plans, not on top of them.",
    primary: { label: "Add a habit", href: "/habits" },
    secondary: "Later",
    notification: {
      title: "Habits that fit your day",
      note: "Placed around your plans.",
      action: "Add habit",
      icon: "repeat",
      tone: "accent",
    },
  },
  {
    slug: "calendar-sync",
    category: "integrations",
    title: "All your calendars, one day",
    line: "Google, Outlook and iCloud sync into Needt and stay in step.",
    primary: { label: "Connect a calendar", href: "/connections" },
    secondary: "Later",
    notification: {
      title: "One day, all calendars",
      note: "Google, Outlook, iCloud in step.",
      action: "Connect",
      icon: "refresh",
      tone: "accent",
    },
  },
  {
    slug: "daily-agent",
    category: "features",
    title: "Your agent visits every morning",
    line: "It reads your day, moves what slipped and leaves a short note.",
    primary: { label: "Set up my morning", href: "/connections#daily-agent" },
    secondary: "Not now",
    notification: {
      title: "Your morning visit",
      note: "A short note every morning.",
      action: "Set up",
      icon: "sun",
      tone: "accent",
    },
  },
  {
    slug: "idea-cards",
    category: "tips",
    title: "Idea cards",
    line: "Ideas you can take or skip, and nothing lands in your plan until you say so.",
    primary: { label: "See today's ideas", href: "/tasks" },
    secondary: "Later",
    notification: {
      title: "Idea cards",
      note: "Take or skip. Your call.",
      action: "See ideas",
      icon: "bulb",
      tone: "accent",
    },
  },
  {
    slug: "ask-needt",
    category: "features",
    title: "Ask Needt",
    line: "Ask anything about your week and get an answer from your own data.",
    primary: { label: "Ask Needt", action: "ask" },
    secondary: "Later",
    notification: {
      title: "Ask Needt",
      note: "Answers from your own data.",
      action: "Ask",
      icon: "sparkles",
      tone: "accent",
    },
  },
  {
    slug: "needs-you",
    category: "features",
    title: "Needs you",
    line: "Before a risky step, your agent stops and asks. Approve with one tap.",
    primary: { label: "See what needs you", href: "/agents" },
    secondary: "Later",
    notification: {
      title: "Needs you",
      note: "Your agent asks before risks.",
      action: "See",
      icon: "alert",
      tone: "risk",
    },
  },
  {
    slug: "agents-board",
    category: "features",
    title: "The agents board",
    line: "See what every agent is doing, claim work and hand it back in one place.",
    primary: { label: "Open the board", href: "/agents" },
    secondary: "Later",
    notification: {
      title: "The agents board",
      note: "Claim work, hand it back.",
      action: "Open",
      icon: "grid",
      tone: "accent",
    },
  },
  {
    slug: "mail-to-tasks",
    category: "integrations",
    title: "Mail becomes tasks",
    line: "Needt reads your inbox and turns what needs doing into tasks.",
    primary: { label: "Connect mail", href: "/mail" },
    secondary: "Not now",
    notification: {
      title: "Mail becomes tasks",
      note: "Your inbox, turned into tasks.",
      action: "Connect",
      icon: "mail",
      tone: "accent",
    },
  },
  {
    slug: "telegram-bot",
    category: "integrations",
    title: "Needt in Telegram",
    line: "Add tasks, get your day and answer your agent from Telegram.",
    primary: { label: "Connect Telegram", href: "/connections" },
    secondary: "Not now",
    notification: {
      title: "Needt in Telegram",
      note: "Tasks and your day, in chat.",
      action: "Connect",
      icon: "brand:telegram",
      tone: "accent",
    },
  },
  {
    slug: "mcp",
    category: "integrations",
    title: "Needt works with your AI",
    line: "Connect Claude, Codex or any MCP client and it can read and plan with you.",
    primary: { label: "Connect an AI", href: "/connections" },
    secondary: "Not now",
    notification: {
      title: "Needt works with your AI",
      note: "Claude and Codex can plan.",
      action: "Connect",
      icon: "plug",
      tone: "accent",
    },
  },
  {
    slug: "open-api",
    category: "integrations",
    title: "Open API",
    line: "Everything in Needt is reachable from your own scripts and tools.",
    primary: { label: "Get an API key", href: "/connections" },
    secondary: "Later",
    notification: {
      title: "Open API",
      note: "Your own scripts and tools.",
      action: "Get key",
      icon: "braces",
      tone: "accent",
    },
  },
  {
    slug: "focus-sounds",
    category: "tips",
    title: "Focus sounds and music",
    line: "Pick a sound or your music and start a focus block in one tap.",
    primary: { label: "Start a focus block", href: "/today" },
    secondary: "Later",
    notification: {
      title: "Focus sounds and music",
      note: "A sound in one tap.",
      action: "Start",
      icon: "headphones",
      tone: "accent",
    },
  },
];

const BY_SLUG = new Map(FEATURE_POPUPS.map((f) => [f.slug, f]));

export function featureBySlug(slug: string): FeaturePopupDef | null {
  return BY_SLUG.get(slug) ?? null;
}

/** What `UserSettings` holds, as the API sends and takes it. */
export interface WhatsNewPrefs {
  whatsNewFeatures: FeatureMode;
  whatsNewTips: FeatureMode;
  whatsNewIntegrations: FeatureMode;
  whatsNewFrequency: FeatureFrequency;
  whatsNewRemindSkipped: boolean;
}

export const WHATS_NEW_DEFAULTS: WhatsNewPrefs = {
  whatsNewFeatures: "popup",
  whatsNewTips: "notification",
  whatsNewIntegrations: "notification",
  whatsNewFrequency: "every",
  whatsNewRemindSkipped: true,
};

export const CATEGORY_PREF: Record<FeatureCategory, keyof WhatsNewPrefs> = {
  features: "whatsNewFeatures",
  tips: "whatsNewTips",
  integrations: "whatsNewIntegrations",
};

/** The same fields as the settings API validates them (`PATCH /api/user-settings`). */
export const whatsNewFieldsSchema = {
  whatsNewFeatures: z.enum(FEATURE_MODES).optional(),
  whatsNewTips: z.enum(FEATURE_MODES).optional(),
  whatsNewIntegrations: z.enum(FEATURE_MODES).optional(),
  whatsNewFrequency: z.enum(FEATURE_FREQUENCIES).optional(),
  whatsNewRemindSkipped: z.boolean().optional(),
} as const;

const oneOf = <T extends string>(
  list: readonly T[],
  value: unknown,
  fallback: T
): T =>
  typeof value === "string" && (list as readonly string[]).includes(value)
    ? (value as T)
    : fallback;

/** A settings row (or a half-loaded one) as prefs; anything odd falls back to the default. */
export function whatsNewPrefsFrom(row: unknown): WhatsNewPrefs {
  const r = (row && typeof row === "object" ? row : {}) as Record<
    string,
    unknown
  >;
  const d = WHATS_NEW_DEFAULTS;
  return {
    whatsNewFeatures: oneOf(
      FEATURE_MODES,
      r.whatsNewFeatures,
      d.whatsNewFeatures
    ),
    whatsNewTips: oneOf(FEATURE_MODES, r.whatsNewTips, d.whatsNewTips),
    whatsNewIntegrations: oneOf(
      FEATURE_MODES,
      r.whatsNewIntegrations,
      d.whatsNewIntegrations
    ),
    whatsNewFrequency: oneOf(
      FEATURE_FREQUENCIES,
      r.whatsNewFrequency,
      d.whatsNewFrequency
    ),
    whatsNewRemindSkipped:
      typeof r.whatsNewRemindSkipped === "boolean"
        ? r.whatsNewRemindSkipped
        : d.whatsNewRemindSkipped,
  };
}
