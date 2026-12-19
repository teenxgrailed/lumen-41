import {
  AGENT_HUB_TAG_RE,
  agentHubBot,
  agentHubTag,
  isAgentHubTask,
  withoutAgentHubTasks,
} from "../agent-hub-task";

describe("agent hub task tag", () => {
  it("matches a bot tag at the start of the title", () => {
    expect(agentHubTag("[grok:Needt Social] Post: IG, X, Threads")).toBe(
      "[grok:Needt Social]"
    );
    expect(agentHubBot("[grok:Needt Social] Post")).toBe("grok");
    expect(agentHubBot("[Codex-2:lane] x")).toBe("Codex-2");
    expect(AGENT_HUB_TAG_RE.test("[a:]")).toBe(true);
  });

  it("ignores leading whitespace", () => {
    expect(isAgentHubTask({ title: "  [grok:x] go" })).toBe(true);
  });

  it("leaves ordinary titles alone", () => {
    for (const title of [
      "Buy milk",
      "Call [mum:later] tonight",
      "[2026] plan",
      "[todo] write",
      "[grok Needt] no colon",
      "[:x] no id",
      "",
      null,
      undefined,
    ])
      expect(isAgentHubTask({ title })).toBe(false);
  });

  it("filters a list and keeps the same array when nothing matches", () => {
    const own = [{ title: "a" }, { title: "b" }];
    expect(withoutAgentHubTasks(own)).toBe(own);
    const mixed = [{ title: "a" }, { title: "[grok:x] b" }, { title: "c" }];
    expect(withoutAgentHubTasks(mixed).map((t) => t.title)).toEqual(["a", "c"]);
  });
});
