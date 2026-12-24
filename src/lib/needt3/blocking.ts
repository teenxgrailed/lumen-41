/**
 * Focus blocking in Settings, the pure part: the editor's draft, what a typed
 * line turns into, and the words a profile row says.
 */
import { BUNDLE_ID, normalizeSite } from "@/lib/blocking-site";

export type BlockingAccessState = "on" | "upgrade" | "off";

/** A profile as `/api/blocking/profiles` returns it. */
export interface BlockingProfileView {
  id: string;
  name: string;
  sites: string[];
  apps: string[];
  mode: "BLOCKLIST" | "ALLOWLIST";
  onFocusSession: boolean;
  eventKeywords: string[];
  calendarFeedIds: string[];
  projectIds: string[];
  enabled: boolean;
}

/** Everything the editor writes. */
export type BlockingDraft = Omit<BlockingProfileView, "id">;

/** A draft as it is sent. The desktop edit form leaves `enabled` out. */
export type BlockingWrite = Omit<BlockingDraft, "enabled"> &
  Partial<Pick<BlockingDraft, "enabled">>;

export const emptyDraft = (): BlockingDraft => ({
  name: "",
  sites: [],
  apps: [],
  mode: "BLOCKLIST",
  onFocusSession: true,
  eventKeywords: [],
  calendarFeedIds: [],
  projectIds: [],
  enabled: true,
});

/** The draft of a saved profile: the editable fields and nothing else. */
export const draftOf = (p: BlockingProfileView): BlockingDraft => ({
  name: p.name,
  sites: [...p.sites],
  apps: [...p.apps],
  mode: p.mode,
  onFocusSession: p.onFocusSession,
  eventKeywords: [...p.eventKeywords],
  calendarFeedIds: [...p.calendarFeedIds],
  projectIds: [...p.projectIds],
  enabled: p.enabled,
});

export const PRESET_TITLE = "Block YouTube and X during focus";

export const presetDraft = (): BlockingDraft => ({
  ...emptyDraft(),
  name: "YouTube and X",
  // twitter.com still resolves to X, and a block is per host.
  sites: ["youtube.com", "x.com", "twitter.com"],
});

/** The preset is offered until some profile already does what it does. */
export const hasPreset = (profiles: readonly BlockingProfileView[]) =>
  profiles.some(
    (p) =>
      p.mode === "BLOCKLIST" &&
      p.onFocusSession &&
      p.sites.includes("youtube.com") &&
      p.sites.includes("x.com")
  );

export type ListKind = "sites" | "apps" | "eventKeywords";

/** One typed or pasted line: what to add, and what is not valid. */
export function parseEntries(
  kind: ListKind,
  text: string
): { values: string[]; bad: string[] } {
  // Keywords may hold spaces ("deep work"); sites and apps never do.
  const parts = text
    .split(kind === "eventKeywords" ? /[,\n]/ : /[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const values: string[] = [];
  const bad: string[] = [];
  for (const part of parts) {
    const value =
      kind === "sites"
        ? normalizeSite(part)
        : kind === "apps"
          ? BUNDLE_ID.test(part) && part.length <= 255
            ? part
            : null
          : part.length <= 80
            ? part.toLowerCase()
            : null;
    if (value === null) bad.push(part);
    else if (!values.includes(value)) values.push(value);
  }
  return { values, bad };
}

export function entryError(kind: ListKind, bad: readonly string[]): string {
  const list = bad.join(", ");
  if (kind === "sites") return `Not a site: ${list}. Try youtube.com.`;
  if (kind === "apps")
    return `Not a bundle id: ${list}. Try com.tinyspeck.slackmacgap.`;
  return `Too long: ${list}`;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** When a profile applies, in words; "" when nothing starts it. */
export function whenText(p: BlockingDraft): string {
  const parts: string[] = [];
  if (p.onFocusSession) parts.push("focus sessions");
  if (p.eventKeywords.length || p.calendarFeedIds.length) parts.push("events");
  if (p.projectIds.length) parts.push("project time");
  return parts.join(", ");
}

/** The row's second line: what it blocks and when. */
export function profileSummary(p: BlockingDraft): string {
  const what =
    p.mode === "ALLOWLIST"
      ? `Allows only ${count(p.sites.length, "site")}`
      : count(p.sites.length, "site");
  const when = whenText(p);
  return `${what} · ${when ? `During ${when}` : "Never applies"}`;
}
