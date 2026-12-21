/** @jest-environment node */
import { computeCooldownMs } from "@/lib/mail/rate-limit-cooldown";
import { parseRetryAfter } from "@/lib/mail/providers";
import { isMailRateLimitError } from "@/lib/mail/sync-failure";

const MIN = 60_000;
const err = (status: number, reason?: string) =>
  Object.assign(new Error("x"), { name: "MailProviderError", status, reason });

describe("computeCooldownMs", () => {
  it("doubles from five minutes with each strike (no jitter)", () => {
    const none = () => 0;
    expect(computeCooldownMs(1, undefined, none)).toBe(5 * MIN);
    expect(computeCooldownMs(2, undefined, none)).toBe(10 * MIN);
    expect(computeCooldownMs(3, undefined, none)).toBe(20 * MIN);
  });

  it("caps at six hours however many strikes", () => {
    expect(computeCooldownMs(50, undefined, () => 1)).toBe(6 * 60 * MIN);
  });

  it("adds up to 20% jitter", () => {
    expect(computeCooldownMs(1, undefined, () => 1)).toBe(6 * MIN);
    expect(computeCooldownMs(1, undefined, () => 0.5)).toBe(5.5 * MIN);
  });

  it("honours a longer Retry-After and ignores a shorter one", () => {
    expect(computeCooldownMs(1, 30 * MIN, () => 0)).toBe(30 * MIN);
    expect(computeCooldownMs(2, 1 * MIN, () => 0)).toBe(10 * MIN);
  });
});

describe("isMailRateLimitError", () => {
  it("recognises Gmail's 403 rate limits and 429", () => {
    expect(isMailRateLimitError(err(403, "rateLimitExceeded"))).toBe(true);
    expect(isMailRateLimitError(err(403, "userRateLimitExceeded"))).toBe(true);
    expect(isMailRateLimitError(err(429))).toBe(true);
  });

  it("does not mistake a permission 403 or a server error for one", () => {
    expect(isMailRateLimitError(err(403, "insufficientPermissions"))).toBe(
      false
    );
    expect(isMailRateLimitError(err(500))).toBe(false);
    expect(isMailRateLimitError(new Error("rateLimitExceeded"))).toBe(false);
    expect(isMailRateLimitError(null)).toBe(false);
  });
});

describe("parseRetryAfter", () => {
  it("reads seconds and HTTP dates", () => {
    expect(parseRetryAfter("120")).toBe(120_000);
    const now = Date.parse("2026-12-21T10:00:00Z");
    expect(parseRetryAfter("Mon, 21 Dec 2026 10:01:00 GMT", now)).toBe(60_000);
    expect(parseRetryAfter("Mon, 21 Dec 2026 09:00:00 GMT", now)).toBe(0);
  });

  it("returns undefined for nothing or garbage", () => {
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter("soon")).toBeUndefined();
  });
});
