/**
 * Pure helpers for the Telegram row on Connections: how a link code is shown,
 * how long it has left, and which bot a deep link points at. No React, no
 * network, so they test without a screen.
 */
import { type Filter, chipOf } from "./derive";

/** What `POST /api/channels/link-code` returns. */
export interface LinkCode {
  channel: string;
  code: string;
  /** ISO time the code stops working. */
  expiresAt: string;
  /** `https://t.me/<bot>?start=<code>`, or null when the bot has no username. */
  deepLink: string | null;
}

/** One entry of `GET /api/channels`. */
export interface ChannelStatus {
  channel: string;
  configured: boolean;
  linked: boolean;
}

/** "483920" -> "483 920": two groups of three read better than six digits. */
export function formatCode(code: string): string {
  const d = code.replace(/\s+/g, "");
  return d.length === 6 ? `${d.slice(0, 3)} ${d.slice(3)}` : d;
}

/** Milliseconds a code has left at `now` (never below 0; 0 for a bad date). */
export function msLeft(expiresAt: string, now: number): number {
  const end = Date.parse(expiresAt);
  return Number.isFinite(end) ? Math.max(0, end - now) : 0;
}

/** 581000 -> "9:41". Rounds up so the clock reads 0:01, not 0:00, until it ends. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

/** "https://t.me/needt_bot?start=483920" -> "@needt_bot"; null if it is not a t.me link. */
export function botHandle(deepLink: string | null): string | null {
  if (!deepLink) return null;
  try {
    const u = new URL(deepLink);
    if (u.hostname !== "t.me" && u.hostname !== "telegram.me") return null;
    const name = u.pathname.split("/").filter(Boolean)[0];
    return name && /^[A-Za-z0-9_]{3,64}$/.test(name) ? `@${name}` : null;
  } catch {
    return null;
  }
}

/** "Or send these 6 digits to @needt_bot" (or to the Needt bot, with no name). */
export function sendLine(deepLink: string | null): string {
  return `Or send these 6 digits to ${botHandle(deepLink) ?? "the Needt bot"}`;
}

export const TELEGRAM_NAME = "Telegram";

export const TELEGRAM_BLURB =
  "Your morning plan and reminders in Telegram. Send the bot a task to add it.";

/**
 * Whether the Telegram card belongs in the grid under the screen's filters: it
 * sits on the "Mail & chat" chip, counts as connected only once linked, and
 * answers a search for its name.
 */
export function telegramShown(
  ch: Pick<ChannelStatus, "linked"> | null | undefined,
  f: Filter
): boolean {
  if (!ch) return false;
  const needle = f.q.trim().toLowerCase();
  // A search ignores the chip and Connected / All, as the catalog's does.
  if (needle)
    return `${TELEGRAM_NAME} ${TELEGRAM_BLURB} telegram chat`
      .toLowerCase()
      .includes(needle);
  if (f.show === "connected" && !ch.linked) return false;
  return !(
    f.chip !== "all" &&
    chipOf({ slug: "telegram", category: "communication" }) !== f.chip
  );
}
