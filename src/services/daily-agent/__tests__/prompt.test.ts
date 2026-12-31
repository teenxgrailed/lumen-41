import { buildDailyAgentTools } from "@/services/connectors/mcp/daily-agent-tools";

import { MCP_OAUTH_URL } from "@/components/needt3/connections/mcp";

import {
  DAILY_AGENT_PROMPT_VERSION,
  DAILY_AGENT_SERVER_URL,
  dailyAgentPrompt,
  dailyAgentRule,
  longestGapMs,
  openTime,
  platformGuides,
  runTimeFromRule,
  runTimesFromRule,
  timesLabel,
} from "../prompt";
import { parseFocusReport } from "../schemas";

describe("the setup steps", () => {
  it("give the address itself and name no place that may be closed", () => {
    expect(DAILY_AGENT_SERVER_URL).toBe(MCP_OAUTH_URL);
    for (const guide of platformGuides("07:00")) {
      const text = guide.steps.join(" ");
      expect(text).not.toMatch(/AI tools|card above|client above|this card/);
      if (guide.platform !== "gemini") {
        expect(text).toContain(DAILY_AGENT_SERVER_URL);
      }
    }
  });
});

describe("daily agent prompt", () => {
  it("carries the version, the skill and the safety rules", () => {
    const text = dailyAgentPrompt();
    expect(text).toContain(DAILY_AGENT_PROMPT_VERSION);
    expect(text).toContain("needt_daily_agent_start");
    expect(text).not.toContain("needt_agent_register");
    expect(text).toMatch(
      /Never send a message or email, pay for anything, publish, or delete/
    );
    expect(text).toContain("needt_agent_task_complete");
    expect(text).toContain("Mark a task done only on evidence");
    expect(text).toContain("toConfirm");
  });

  it("names the argument the completion and heartbeat tools require", () => {
    const text = dailyAgentPrompt();
    expect(text).toContain(
      "needt_agent_task_complete on the run (id = the itemId from step 1)"
    );
    expect(text).toContain(
      "needt_agent_task_update with id = that itemId and heartbeat true"
    );
  });

  it("asks about money only through the budget connector, in the person's currency", () => {
    const text = dailyAgentPrompt();
    expect(text).toContain("only if a Needt-budget connector is connected");
    expect(text).toContain("the amount in my currency");
    expect(text).toContain("If my memories say what comes first");
    expect(text).not.toMatch(/resale|relist|reprice|\bCHF\b|\bEUR\b|\bUSD\b/i);
  });

  it("test_prompt_reads_focus_and_only_proposes", () => {
    const text = dailyAgentPrompt();
    expect(DAILY_AGENT_PROMPT_VERSION).toBe("2026-12-31.2");
    expect(text).toContain("needt_day_focus_get");
    expect(text).toContain("needt_day_focus_propose");
    expect(text).toContain("at most 7 per run");
    expect(text).toContain("Focus: <today's planned projects in order");
    expect(text).toContain("Focus: none");
    expect(text).toContain('"weekFocus"');
    expect(text).toContain('"focusProposals"');
    // The agent is told never to set focus, and never to call the setter.
    expect(text).toContain("never call needt_day_focus_set");
    expect(text).not.toMatch(/(?<!never )call needt_day_focus_set/);
  });

  it("reports a project's stage change and a stage current for over 7 days, only with the roadmap on", () => {
    const text = dailyAgentPrompt();
    expect(text).toContain("needt_roadmap_get");
    expect(text).toContain('source "projects"');
    expect(text).toContain("current.since is within the last 24 hours");
    expect(text).toContain("current.days is more than 7");
    expect(text).toContain("roadmap_off");
    expect(text).toContain("full runs only");
    // Read-only: the agent never closes a stage or sets the roadmap.
    expect(text).toContain("never close a stage");
    expect(text).not.toContain("needt_roadmap_set");
  });

  it("reads the focus part of a report and drops what is malformed", () => {
    const good = {
      focus: {
        date: "2026-12-21",
        projects: [{ projectId: "p1", projectName: "Needt" }],
        tasksPlaced: 3,
      },
      weekFocus: [
        { date: "2026-12-21", projects: [], tasksPlaced: 0 },
        { date: "2026-12-22", projects: [], tasksPlaced: 1 },
      ],
      focusProposals: [{ date: "2026-12-23", projectId: "p2", note: "4 open" }],
    };
    expect(parseFocusReport(good)).toEqual(good);
    expect(parseFocusReport({ focus: { date: "tomorrow" } })).toEqual({
      focus: null,
      weekFocus: [],
      focusProposals: [],
    });
    expect(parseFocusReport(undefined).focus).toBeNull();
    expect(
      parseFocusReport({ promptVersion: "2026-12-19.4" }).weekFocus
    ).toEqual([]);
  });

  it("asks for one scheduled task, and for one per visit when there are more", () => {
    const step = (label: string) =>
      platformGuides(label).find((g) => g.platform === "claude")!.steps[2];
    expect(step("07:00")).toBe(
      "Paste the prompt. Set the trigger to Daily at 07:00."
    );
    expect(step("07:00 and 19:00")).toContain("one task per time");
  });

  it("opens the run 30 minutes early and reads the time back", () => {
    expect(openTime(7, 0)).toEqual({ hour: 6, minute: 30 });
    expect(openTime(0, 10)).toEqual({ hour: 23, minute: 40 });
    const rule = dailyAgentRule([{ hour: 7, minute: 0 }]);
    expect(rule).toBe("FREQ=DAILY;BYHOUR=6;BYMINUTE=30;BYSECOND=0");
    expect(runTimeFromRule(rule)).toEqual({ hour: 7, minute: 0 });
    expect(runTimeFromRule(dailyAgentRule([{ hour: 0, minute: 10 }]))).toEqual({
      hour: 0,
      minute: 10,
    });
  });

  it("holds several run times in one rule, earliest first", () => {
    const times = [
      { hour: 19, minute: 0 },
      { hour: 7, minute: 0 },
      { hour: 13, minute: 0 },
    ];
    const rule = dailyAgentRule(times);
    expect(rule).toBe("FREQ=DAILY;BYHOUR=6,12,18;BYMINUTE=30;BYSECOND=0");
    expect(runTimesFromRule(rule)).toEqual([
      { hour: 7, minute: 0 },
      { hour: 13, minute: 0 },
      { hour: 19, minute: 0 },
    ]);
    expect(timesLabel(runTimesFromRule(rule))).toBe("07:00, 13:00 and 19:00");
  });

  it("measures the longest wait between runs across midnight", () => {
    const h = 60 * 60 * 1000;
    expect(longestGapMs([{ hour: 7, minute: 0 }])).toBe(24 * h);
    expect(
      longestGapMs([
        { hour: 7, minute: 0 },
        { hour: 13, minute: 0 },
        { hour: 19, minute: 0 },
      ])
    ).toBe(12 * h);
  });

  it("tells light runs apart and asks before new work", () => {
    const text = dailyAgentPrompt();
    expect(text).toContain('mode "light"');
    expect(text).toContain("stopMoving");
    expect(text).toContain("recentlyDone");
    expect(text).toContain("Never delete");
  });

  it("marks only Claude as documented for connectors in scheduled runs", () => {
    const guides = platformGuides("07:00", "opus");
    expect(
      guides.find((g) => g.platform === "claude")?.mcpInScheduledRuns
    ).toBe(true);
    expect(guides.filter((g) => g.mcpInScheduledRuns)).toHaveLength(1);
    expect(guides[0].steps.join(" ")).toContain("Opus");
  });
});

it("the start tool says which argument completes the run", () => {
  const tools = buildDailyAgentTools(((def: object) => def) as never);
  const start = tools.find((t) => t.name === "needt_daily_agent_start");
  expect(start?.description).toContain(
    "needt_agent_task_complete with id = the itemId you got"
  );
});
