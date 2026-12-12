import { isAgentTitle, stripAgentTag } from "../agent-owned";

describe("agent-owned titles", () => {
  it("recognises the tags agents put on their tasks", () => {
    for (const title of [
      "[grok:Needt Social] Post: IG, X, Threads · needt · One line composer",
      "[Grok:Work] Apply",
      "[claude] Review",
      "[codex: lane 2] Port",
      "  [agent] x",
    ]) {
      expect(isAgentTitle(title)).toBe(true);
    }
  });

  it("leaves the person's own titles alone", () => {
    for (const title of [
      "Call the landlord",
      "[Draft] Landing copy",
      "Fix [grok:x] later",
      "Grokking algorithms",
      "",
      null,
      undefined,
    ]) {
      expect(isAgentTitle(title)).toBe(false);
    }
  });

  it("strips tags, repeated ones too, but never empties a text", () => {
    expect(stripAgentTag("[grok:A] [claude] Do it")).toBe("Do it");
    expect(stripAgentTag("[grok:A]")).toBe("[grok:A]");
    expect(stripAgentTag("Plain")).toBe("Plain");
  });
});
