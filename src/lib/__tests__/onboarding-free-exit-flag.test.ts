import {
  ONBOARDING_FREE_EXIT,
  UNCACHED_FLAGS,
  isKnownFeatureFlag,
} from "../feature-flags-keys";

describe("onboarding_free_exit", () => {
  it("is a known flag, read fresh like the other onboarding flags", () => {
    expect(ONBOARDING_FREE_EXIT).toBe("onboarding_free_exit");
    expect(isKnownFeatureFlag(ONBOARDING_FREE_EXIT)).toBe(true);
    expect(UNCACHED_FLAGS.has(ONBOARDING_FREE_EXIT)).toBe(true);
  });
});
