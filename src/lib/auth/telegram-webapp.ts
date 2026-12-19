import { createHmac, timingSafeEqual } from "crypto";

/**
 * Telegram Mini App sign-in. When Needt opens from the bot's menu button,
 * Telegram hands the page `initData`: the Telegram user and a timestamp,
 * signed with a key derived from the bot token. A valid signature proves the
 * Telegram account; the Needt account is the one that chat is linked to.
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */

/** initData older than this is refused (a captured link stops working). */
export const TELEGRAM_INIT_DATA_MAX_AGE_SECONDS = 24 * 60 * 60;

/** initData longer than this is refused before any hashing. */
const INIT_DATA_MAX_CHARS = 4096;

/**
 * The Telegram user id from `initData` when its signature matches the bot
 * token and it is at most a day old; otherwise null. Never throws.
 */
export function verifyTelegramInitData(
  initData: string,
  botToken: string,
  nowMs: number,
  maxAgeSeconds: number = TELEGRAM_INIT_DATA_MAX_AGE_SECONDS
): { telegramUserId: string } | null {
  if (!initData || initData.length > INIT_DATA_MAX_CHARS || !botToken) {
    return null;
  }
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete("hash");
  const checkString = [...params.entries()]
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join("\n");
  // "WebAppData" is the fixed public label from Telegram's spec, not a secret;
  // the secret is the bot token passed to update().
  // nosemgrep: javascript.lang.security.audit.hardcoded-hmac-key.hardcoded-hmac-key
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expected = createHmac("sha256", secret).update(checkString).digest();
  const given = Buffer.from(hash, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || authDate <= 0) return null;
  const ageSeconds = nowMs / 1000 - authDate;
  // A little clock skew forward is fine; the past is bounded.
  if (ageSeconds > maxAgeSeconds || ageSeconds < -300) return null;
  try {
    const user = JSON.parse(params.get("user") ?? "") as { id?: unknown };
    const id = user?.id;
    if (typeof id !== "number" && typeof id !== "string") return null;
    const telegramUserId = String(id);
    return /^\d{1,20}$/.test(telegramUserId) ? { telegramUserId } : null;
  } catch {
    return null;
  }
}
