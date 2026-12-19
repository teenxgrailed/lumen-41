import { dayFocusToolHidden } from "../server";
import { MCP_TOOLS, isDayFocusTool, listMcpTools } from "../tools";

const mockState = { enabled: true };

jest.mock("@/lib/feature-flags", () => ({
  agentHubEnabled: async () => false,
  dayFocusEnabled: async () => mockState.enabled,
  dayPlanEnabled: async () => true,
  isFeatureEnabled: async () => false,
}));
jest.mock("@/lib/prisma", () => ({ prisma: {} }));

const DAY_FOCUS_TOOLS = [
  "needt_day_focus_get",
  "needt_day_focus_set",
  "needt_day_focus_propose",
];

describe("day focus kill switch in MCP", () => {
  it("covers exactly the three day focus tools", () => {
    expect(MCP_TOOLS.filter(isDayFocusTool).map((t) => t.name)).toEqual(
      DAY_FOCUS_TOOLS
    );
  });

  it("test_kill_switch_hides_day_focus_tools", async () => {
    const scopes = ["needt.read", "needt.write"] as const;
    const off = listMcpTools([...scopes], { dayFocus: false }).map(
      (tool) => tool.name
    );
    for (const name of DAY_FOCUS_TOOLS) expect(off).not.toContain(name);
    expect(off).toContain("needt_search");

    const on = listMcpTools([...scopes], { dayFocus: true }).map(
      (tool) => tool.name
    );
    for (const name of DAY_FOCUS_TOOLS) expect(on).toContain(name);

    mockState.enabled = false;
    expect(await dayFocusToolHidden({ name: "needt_day_focus_set" }, "u")).toBe(
      true
    );
    expect(await dayFocusToolHidden({ name: "needt_search" }, "u")).toBe(false);
    mockState.enabled = true;
  });

  it("the read tool is read-only and the two writers are not", () => {
    const byName = new Map(MCP_TOOLS.map((tool) => [tool.name, tool]));
    expect(byName.get("needt_day_focus_get")?.annotations.readOnlyHint).toBe(
      true
    );
    expect(byName.get("needt_day_focus_set")?.annotations.readOnlyHint).toBe(
      false
    );
    expect(
      byName.get("needt_day_focus_propose")?.annotations.readOnlyHint
    ).toBe(false);
  });
});
