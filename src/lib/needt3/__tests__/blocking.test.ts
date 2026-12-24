import {
  type BlockingProfileView,
  draftOf,
  emptyDraft,
  hasPreset,
  parseEntries,
  presetDraft,
  profileSummary,
} from "../blocking";

const profile = (
  patch: Partial<BlockingProfileView> = {}
): BlockingProfileView => ({ id: "p1", ...emptyDraft(), name: "A", ...patch });

describe("parseEntries", () => {
  it("reads several pasted sites and names the bad ones", () => {
    expect(
      parseEntries("sites", "https://www.YouTube.com/a, x.com\nnope x.com")
    ).toEqual({ values: ["youtube.com", "x.com"], bad: ["nope"] });
  });

  it("keeps spaces inside a title word", () => {
    expect(parseEntries("eventKeywords", "Deep Work, exam")).toEqual({
      values: ["deep work", "exam"],
      bad: [],
    });
  });

  it("checks bundle ids", () => {
    expect(parseEntries("apps", "com.tinyspeck.slackmacgap Slack")).toEqual({
      values: ["com.tinyspeck.slackmacgap"],
      bad: ["Slack"],
    });
  });
});

describe("profile words", () => {
  it("says what is blocked and when", () => {
    expect(profileSummary(profile({ sites: ["x.com"] }))).toBe(
      "1 site · During focus sessions"
    );
    expect(
      profileSummary(
        profile({
          mode: "ALLOWLIST",
          onFocusSession: false,
          eventKeywords: ["exam"],
          projectIds: ["p"],
        })
      )
    ).toBe("Allows only 0 sites · During events, project time");
    expect(profileSummary(profile({ onFocusSession: false }))).toBe(
      "0 sites · Never applies"
    );
  });

  it("offers the preset until a profile already does it", () => {
    expect(hasPreset([])).toBe(false);
    expect(hasPreset([{ id: "p", ...presetDraft() }])).toBe(true);
    expect(
      hasPreset([{ id: "p", ...presetDraft(), onFocusSession: false }])
    ).toBe(false);
  });

  it("copies a saved profile without its id", () => {
    expect(draftOf(profile({ sites: ["x.com"] }))).not.toHaveProperty("id");
  });
});
