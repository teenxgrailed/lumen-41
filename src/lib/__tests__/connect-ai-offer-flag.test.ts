import {
  CONNECT_AI_OFFER,
  UNCACHED_FLAGS,
  isKnownFeatureFlag,
} from "../feature-flags-keys";

describe("connect_ai_offer", () => {
  it("is a known flag, read fresh like the other onboarding flags", () => {
    expect(CONNECT_AI_OFFER).toBe("connect_ai_offer");
    expect(isKnownFeatureFlag(CONNECT_AI_OFFER)).toBe(true);
    expect(UNCACHED_FLAGS.has(CONNECT_AI_OFFER)).toBe(true);
  });
});
