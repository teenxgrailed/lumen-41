import {
  PUSH_BODY_MAX,
  PUSH_TITLE_MAX,
  clip,
  pushBody,
  pushTitle,
} from "../copy";

describe("push copy", () => {
  it("flattens whitespace and leaves short text alone", () => {
    expect(clip("  Write\n the   brief ", 40)).toBe("Write the brief");
  });
  it("cuts long text with an ellipsis at the limit", () => {
    const title = pushTitle("x".repeat(100));
    expect(title).toHaveLength(PUSH_TITLE_MAX);
    expect(title.endsWith("…")).toBe(true);
    expect(pushBody("y".repeat(300))).toHaveLength(PUSH_BODY_MAX);
  });

  it("strips an agent's internal tag from a title and a body", () => {
    expect(pushTitle("[grok:Needt Social] Post: IG, X, Threads")).toBe(
      "Post: IG, X, Threads"
    );
    expect(pushBody("[claude] Review the PR")).toBe("Review the PR");
    expect(pushBody("[Grok: Work] [agent] Two tags")).toBe("Two tags");
  });
  it("keeps brackets that are not an agent tag, and a tag that is the whole text", () => {
    expect(pushTitle("[Draft] Landing copy")).toBe("[Draft] Landing copy");
    expect(pushTitle("Ship [grok:x] later")).toBe("Ship [grok:x] later");
    expect(pushTitle("[grok:Needt Social]")).toBe("[grok:Needt Social]");
  });
});
