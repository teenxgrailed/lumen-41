import {
  AGENT_HUB_TAG_RE,
  SHOW_AGENT_HUB_TASKS_DESC,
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

describe("Next up never picks an Agent Hub task", () => {
  const own = {
    id: "own",
    title: "Write the onboarding email",
    done: false,
    noSlot: true,
    dueDate: "2026-07-16",
    scheduledStart: null,
    isFixed: false,
  };
  const bot = { ...own, id: "bot", title: "[grok:Needt Social] Post" };

  it("phone: nextUp skips the bot's task", () => {
    const { nextUp } = jest.requireActual("@/lib/needt3/day");
    expect(nextUp({ late: [], day: [bot, own] }).nu?.id).toBe("own");
    expect(nextUp({ late: [], day: [bot] }).nu).toBeNull();
  });

  it("desktop: pickNextUp skips the bot's task", () => {
    const { pickNextUp } = jest.requireActual(
      "@/components/needt3/home/derive"
    );
    expect(pickNextUp([], [bot, own])?.task.id).toBe("own");
    expect(pickNextUp([], [bot])).toBeNull();
  });
});

it("Home v2: pickNow skips the bot's task", () => {
  const { pickNow } = jest.requireActual("@/components/needt3/home/now");
  const base = {
    done: false,
    noSlot: true,
    dueDate: "2026-07-16",
    scheduledStart: null,
    isFixed: false,
  };
  const own = { ...base, id: "own", title: "Write the onboarding email" };
  const bot = { ...base, id: "bot", title: "[grok:Needt Social] Post" };
  const pick = (dayOpen: unknown[]) =>
    pickNow({ schedule: [], dayOpen, nowHour: 10, today: "2026-07-16" });
  expect(pick([bot, own])?.task?.id).toBe("own");
  expect(pick([bot])).toBeNull();
});

describe("the settings line about bot tasks", () => {
  it("shows no tag syntax and no bot name", () => {
    expect(SHOW_AGENT_HUB_TASKS_DESC).not.toMatch(/\[|\]|grok|claude|codex/i);
  });
});
