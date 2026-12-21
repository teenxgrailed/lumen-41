import { logger } from "@/lib/logger";
import { getRedisConnection } from "@/lib/queue/connection";
import { withRedisTimeout } from "@/lib/security/rate-limit";

const LOG_SOURCE = "MailRateLimitCooldown";

const BASE_MS = 5 * 60 * 1_000;
const MAX_MS = 6 * 60 * 60 * 1_000;
/** Strikes are forgotten after a day without a rate limit. */
const STRIKE_TTL_SECONDS = 24 * 60 * 60;

const cooldownKey = (accountId: string) =>
  `needt:mail-sync:cooldown:${accountId}`;
const strikeKey = (accountId: string) => `needt:mail-sync:strikes:${accountId}`;

/**
 * How long to leave an account alone after its `strikes`-th rate limit in a
 * row: exponential from five minutes (the sync interval), at least what the
 * provider asked for in Retry-After, capped at six hours, with up to 20%
 * jitter on top so accounts that were limited together do not return together.
 * `random` is injectable for tests.
 */
export function computeCooldownMs(
  strikes: number,
  retryAfterMs?: number,
  random: () => number = Math.random
): number {
  const exponent = Math.max(0, Math.min(strikes, 20) - 1);
  const backoff = Math.min(MAX_MS, BASE_MS * 2 ** exponent);
  const wanted = Math.max(backoff, retryAfterMs ?? 0);
  return Math.min(MAX_MS, Math.round(wanted * (1 + 0.2 * random())));
}

const STRIKE_SCRIPT = `
local n = redis.call("INCR", KEYS[1])
redis.call("EXPIRE", KEYS[1], ARGV[1])
return n
`;

/** True while the account is cooling down. Fails open: Redis trouble must not
    stop a sync that would have worked. */
export async function isMailSyncCoolingDown(
  accountId: string
): Promise<boolean> {
  try {
    const value = await withRedisTimeout(
      getRedisConnection().get(cooldownKey(accountId)) as Promise<
        string | null
      >
    );
    return value !== null;
  } catch (error) {
    logger.warn(
      "Could not read the mail sync cooldown",
      { error: error instanceof Error ? error.message : "Unknown error" },
      LOG_SOURCE
    );
    return false;
  }
}

/**
 * Starts (or extends) the cooldown after a rate limit and returns its length
 * in ms, or null when Redis could not store it. The key expires by itself, so
 * nothing needs clearing.
 */
export async function startMailSyncCooldown(
  accountId: string,
  retryAfterMs?: number
): Promise<number | null> {
  try {
    const redis = getRedisConnection();
    const strikes = await withRedisTimeout(
      redis.eval(
        STRIKE_SCRIPT,
        1,
        strikeKey(accountId),
        String(STRIKE_TTL_SECONDS)
      ) as Promise<number>
    );
    const ms = computeCooldownMs(strikes, retryAfterMs);
    await withRedisTimeout(
      redis.set(cooldownKey(accountId), String(strikes), "PX", ms)
    );
    return ms;
  } catch (error) {
    logger.warn(
      "Could not store the mail sync cooldown",
      { error: error instanceof Error ? error.message : "Unknown error" },
      LOG_SOURCE
    );
    return null;
  }
}
