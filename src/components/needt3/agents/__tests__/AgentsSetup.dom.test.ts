/**
 * @jest-environment jsdom
 *
 * The first-visit setup: pick agents on the arc, see the connect steps with
 * the real connector address, "Connected" only once a new agent actually
 * appears in the hub, then finish and land on the Map.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import {
  AgentsSetup,
  MANUAL_AFTER_MS,
  alreadyConnected,
  onboardingSeen,
} from "../AgentsSetup";
import { CONNECTOR_URL } from "../connect-guide";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/lib/notifications", () => ({
  notify: { success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

let host: HTMLElement;
let root: Root;
const onDone = jest.fn();
const onFinish = jest.fn();

function render(agentCount: number, known: string[] = []) {
  act(() => {
    root.render(h(AgentsSetup, { agentCount, known, onDone, onFinish }));
  });
}
const $ = (s: string) => host.querySelector<HTMLElement>(s);
const click = (el: HTMLElement | null) =>
  act(() => {
    el!.click();
  });

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get() {
      return 1200;
    },
  });
});
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  window.localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
});

describe("Agents setup", () => {
  it("walks pick, connect and finish, with real connection detection", () => {
    render(1);
    expect($(".ag-cnt")?.textContent).toBe("1 / 3");
    // Eight agents on the arc; two picked by default.
    expect(host.querySelectorAll("[data-ag-setup-agent]")).toHaveLength(8);
    expect(
      $('[data-ag-setup-agent="claude"]')?.getAttribute("aria-pressed")
    ).toBe("true");
    click($('[data-ag-setup-agent="claude"]'));
    click($('[data-ag-setup-agent="chatgpt"]'));
    expect(($("[data-ag-setup-continue]") as HTMLButtonElement).disabled).toBe(
      true
    );
    click($('[data-ag-setup-agent="cursor"]'));
    click($("[data-ag-setup-continue]"));

    expect($(".ag-cnt")?.textContent).toBe("2 / 3");
    expect($(".ag-card2-hd h2")?.textContent).toBe("Connect Cursor");
    expect($("[data-ag-setup-url]")?.textContent).toBe(CONNECTOR_URL);
    expect(
      $("[data-ag-setup-status]")?.getAttribute("data-ag-setup-status")
    ).toBe("wait");
    expect(($("[data-ag-setup-finish]") as HTMLButtonElement).disabled).toBe(
      true
    );

    // A new agent shows up in the hub: connected.
    render(2);
    expect(
      $("[data-ag-setup-status]")?.getAttribute("data-ag-setup-status")
    ).toBe("ok");
    click($("[data-ag-setup-finish]"));
    expect(onFinish).toHaveBeenCalled();
    expect(onboardingSeen()).toBe(true);
    act(() => {
      jest.advanceTimersByTime(4000);
    });
    expect(onDone).toHaveBeenCalled();
  });

  it("gives Claude the same connector path as the other places", () => {
    render(0);
    click($("[data-ag-setup-continue]"));
    const steps = Array.from(host.querySelectorAll(".ag-stp span")).map(
      (s) => s.textContent
    );
    expect(steps).toEqual([
      "Open Claude → Customize → Connectors",
      "Click + Add → Add custom connector and paste this address",
      "Approve access to your Needt",
    ]);
  });

  it("draws every agent and tool tile as a brand mark, never a letter", () => {
    render(0);
    const tiles = host.querySelectorAll("[data-ag-setup-agent]");
    expect(tiles.length).toBeGreaterThanOrEqual(8);
    for (const tile of Array.from(tiles))
      expect(tile.querySelector("[data-brand-icon]")).not.toBeNull();
    expect(host.querySelector(".ag-mono")).toBeNull();
    for (const id of ["grok", "mcp", "openai", "n8n"])
      expect(host.querySelector(`[data-brand-icon="${id}"]`)).not.toBeNull();
  });

  it("leaves with Not now, and remembers it", () => {
    render(0);
    click($("[data-ag-onboard-skip]"));
    expect(onDone).toHaveBeenCalled();
    expect(onboardingSeen()).toBe(true);
  });

  it("says Connected at once when the picked agent is already connected", () => {
    // Claude's MCP is connected already (an OAuth app named "Claude").
    render(4, ["Codex other", "Claude"]);
    click($("[data-ag-setup-continue]"));
    expect($(".ag-card2-hd h2")?.textContent).toBe("Connect Claude");
    expect(
      $("[data-ag-setup-status]")?.getAttribute("data-ag-setup-status")
    ).toBe("ok");
    expect(($("[data-ag-setup-finish]") as HTMLButtonElement).disabled).toBe(
      false
    );
  });

  it("offers to go on by hand after waiting", () => {
    render(0);
    click($("[data-ag-setup-continue]"));
    expect($("[data-ag-setup-manual]")).toBeNull();
    act(() => {
      jest.advanceTimersByTime(MANUAL_AFTER_MS + 10);
    });
    click($("[data-ag-setup-manual]"));
    expect(onFinish).toHaveBeenCalled();
    expect(onboardingSeen()).toBe(true);
  });

  it("matches what is connected by name, kind or app", () => {
    expect(alreadyConnected("claude", "Claude", ["Claude Desktop"])).toBe(true);
    expect(alreadyConnected("codex", "Codex", ["codex"])).toBe(true);
    expect(alreadyConnected("gemini", "Gemini", ["Claude"])).toBe(false);
    expect(alreadyConnected("mcp", "Other MCP", [])).toBe(false);
    expect(alreadyConnected("mcp", "Other MCP", ["n8n"])).toBe(true);
    // Whole words, not substrings.
    expect(alreadyConnected("claude", "Claude", ["Claudette"])).toBe(false);
    // Other MCP is not lit by a named agent.
    expect(
      alreadyConnected("mcp", "Other MCP", ["Claude other", "codex"])
    ).toBe(false);
  });
});
