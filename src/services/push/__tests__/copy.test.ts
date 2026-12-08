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
});
