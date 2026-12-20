/**
 * Browser tab titles for the app. A tab says only where you are: the section
 * name, no product suffix, so a row of tabs reads as a row of places (the
 * icon already says it is Needt). Labels come from the shell's own places so a
 * rename in the sidebar renames the tab; routes outside the sidebar are listed
 * here. The root default (APP_TITLE) is for pages with no section.
 */
import type { Metadata } from "next";

import { PLACES, type PlaceId } from "@/components/needt3/shell/places";

const PLACE_TITLES = Object.fromEntries(
  PLACES.map((p) => [p.id, p.label])
) as Record<PlaceId, string>;

export const SECTION_TITLES = {
  ...PLACE_TITLES,
  connections: "Connections",
  settings: "Settings",
  setup: "Setup",
  signIn: "Sign in",
  resetPassword: "Reset password",
  confirmEmail: "Confirm email",
  desktopApp: "Desktop app",
  chat: "Chat",
  focus: "Focus",
  quickAdd: "Quick add",
  share: "Share",
  operations: "Operations",
  adminOverview: "Overview",
  adminUsers: "Users",
  adminEmail: "Email",
  adminFlags: "Flags",
  adminFeedback: "Feedback",
  adminPopups: "Popups",
  adminPromo: "Promo codes",
  adminBugs: "Bug reports",
  system: "System settings",
  connectApp: "Connect an app",
  agents: "Agents",
  budget: "Budget",
  learn: "Learn",
  roadmap: "Roadmap",
  notFound: "Not found",
} as const;

export type SectionKey = keyof typeof SECTION_TITLES;

/** `export const metadata = sectionMetadata("calendar")`. */
/**
 * The one route title that carries the product name: the sign-in page is the
 * public way into the app, and the brand there tells search engines that
 * "Needt" is a name, not a typo of "needn't" (owner, 22.11.2026). Every other
 * route keeps the section name alone.
 */
export const SIGN_IN_PAGE_TITLE = "Needt — Log in";

export function sectionMetadata(key: SectionKey): Metadata {
  return { title: SECTION_TITLES[key] };
}

/** An item's own name when it has one, else its section's. */
export function itemTitle(
  name: string | null | undefined,
  section: SectionKey
): string {
  const trimmed = name?.trim();
  return trimmed ? trimmed : SECTION_TITLES[section];
}
