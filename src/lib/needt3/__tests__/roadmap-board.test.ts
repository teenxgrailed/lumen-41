import {
  boardMilestoneIds,
  planPageIdOf,
  whereWeAre,
} from "@/lib/needt3/roadmap-board";

describe("planPageIdOf", () => {
  it("reads plan-page from the project description", () => {
    expect(planPageIdOf("plan-page: cm1abc2def3")).toBe("cm1abc2def3");
    expect(planPageIdOf("Launch Needt.\nplan-page: pg_12345678\nmore")).toBe(
      "pg_12345678"
    );
  });
  it("is null without one", () => {
    expect(planPageIdOf(null)).toBeNull();
    expect(planPageIdOf("")).toBeNull();
    expect(planPageIdOf("the plan-pages are great")).toBeNull();
    expect(planPageIdOf("plan-page: ")).toBeNull();
  });
});

const page = (...lines: string[]) => lines.join("\n");

describe("whereWeAre", () => {
  it("is the next-session line of the newest handoff", () => {
    const md = page(
      "# Plan · Launch",
      "## Log",
      "- 2026-12-01 · add · 3 milestones",
      "- 2026-12-05 · complete · Auth · PR #41 merged",
      "## Handoff",
      "### Handoff 2026-12-03",
      "- next session should: do the old thing",
      "- do not repeat: none",
      "### Handoff 2026-12-06",
      "- next session should: wire the billing webhook",
      "- needs human: pick a plan"
    );
    expect(whereWeAre(md)).toBe("wire the billing webhook");
  });

  it("the newest by date wins even when it is not the last on the page", () => {
    const md = page(
      "### Handoff 2026-12-09",
      "- next session should: newest",
      "### Handoff 2026-12-02",
      "- next session should: older but lower on the page"
    );
    expect(whereWeAre(md)).toBe("newest");
  });

  it("with undated handoffs the last one wins", () => {
    const md = page(
      "### Handoff",
      "- next session should: first",
      "### Handoff",
      "- next session should: second"
    );
    expect(whereWeAre(md)).toBe("second");
  });

  it("falls back to the newest log line when there is no handoff", () => {
    const md = page(
      "## Log",
      "- 2026-12-05 · complete · Auth · PR #41 merged",
      "- 2026-12-01 · add · 3 milestones",
      "- 2026-12-05 · start · Billing"
    );
    // The same day: the later line wins.
    expect(whereWeAre(md)).toBe("2026-12-05 · start · Billing");
  });

  it("falls back to the log when the newest handoff has no next-session line", () => {
    const md = page(
      "- 2026-12-05 · complete · Auth",
      "### Handoff 2026-12-06",
      "- do not repeat: none"
    );
    expect(whereWeAre(md)).toBe("2026-12-05 · complete · Auth");
  });

  it("takes an older handoff's line before the log when the newest has none", () => {
    const md = page(
      "- 2026-12-05 · complete · Auth",
      "### Handoff 2026-12-01",
      "- next session should: older",
      "### Handoff 2026-12-06",
      "- needs human: nothing"
    );
    expect(whereWeAre(md)).toBe("older");
  });

  it("is null for nothing readable", () => {
    expect(whereWeAre(null)).toBeNull();
    expect(whereWeAre("")).toBeNull();
    expect(whereWeAre("# Plan\n\nJust prose, no log.")).toBeNull();
  });

  it("drops markdown escapes and bold, and caps a long line", () => {
    expect(
      whereWeAre(
        "### Handoff 2026-12-06\n- next session should: **ship** the v1 \\- then rest"
      )
    ).toBe("ship the v1 - then rest");
    expect(
      whereWeAre(
        `### Handoff 2026-12-06\n- next session should: ${"x".repeat(400)}`
      )!.length
    ).toBeLessThanOrEqual(240);
  });
});

describe("boardMilestoneIds", () => {
  const t = (id: string, dependsOnId: string | null, natural: number) => ({
    id,
    dependsOnId,
    natural,
  });

  it("the chained tasks, in chain order; loose tasks are left out", () => {
    expect(
      boardMilestoneIds([
        t("loose", null, 0),
        t("c", "b", 1),
        t("a", null, 2),
        t("b", "a", 3),
      ])
    ).toEqual(["a", "b", "c"]);
  });

  it("the head of a chain counts even though it waits on nothing", () => {
    expect(boardMilestoneIds([t("a", null, 0), t("b", "a", 1)])).toEqual([
      "a",
      "b",
    ]);
  });

  it("a wait on a task outside the project does not make a chain", () => {
    expect(
      boardMilestoneIds([t("a", "elsewhere", 0), t("b", null, 1)])
    ).toEqual([]);
  });

  it("none chained, none picked", () => {
    expect(boardMilestoneIds([t("a", null, 0), t("b", null, 1)])).toEqual([]);
    expect(boardMilestoneIds([])).toEqual([]);
  });
});
