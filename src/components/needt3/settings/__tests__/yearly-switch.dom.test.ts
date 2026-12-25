/**
 * @jest-environment jsdom
 *
 * Monthly to yearly on the desktop card and the phone's Plan page: offer,
 * confirm, leaving for Creem (once), coming back, and the states that only
 * explain.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import type { V3Plan } from "@/lib/needt3/hooks/plan";
import { SWITCH_MARKER } from "@/lib/needt3/hooks/yearly-switch";

import { YearlySwitchGroup } from "../../phone/settings/YearlySwitchGroup";
import { YearlySwitch } from "../YearlySwitch";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let planData: Partial<V3Plan> | undefined;
const mockRefetch = jest.fn();
const mockPortal = jest.fn();

jest.mock("@/lib/needt3/hooks/plan", () => ({
  CHECKOUT_WATCH_EVERY_MS: 3_000,
  CHECKOUT_WATCH_FOR_MS: 90_000,
  usePlan: () => ({ data: planData, refetch: mockRefetch }),
}));
jest.mock("@/lib/needt3/hooks/account", () => ({
  openBillingPortal: () => mockPortal(),
}));
jest.mock("@/lib/notifications", () => ({ notify: { error: jest.fn() } }));
jest.mock("../../ctx/PortalScope", () => ({
  useV3PortalContainer: () => null,
}));
jest.mock("../../ctx/useExit", () => ({ useExit: () => ({}) }));

const monthly: Partial<V3Plan> = {
  kind: "monthly",
  yearlySwitch: "offer",
  currentPeriodEnd: "2099-09-01T00:00:00.000Z",
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  window.sessionStorage.clear();
  mockPortal.mockReset().mockResolvedValue({ ok: true });
  mockRefetch.mockReset();
  planData = { ...monthly };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const view = () =>
  host
    .querySelector("[data-yearly-switch]")
    ?.getAttribute("data-yearly-switch");

function button(label: string) {
  const found = Array.from(host.querySelectorAll("button")).find((b) =>
    b.textContent?.includes(label)
  );
  if (!found) throw new Error(`No button "${label}" in: ${host.textContent}`);
  return found;
}

async function click(label: string) {
  await act(async () => {
    button(label).click();
  });
}

describe.each([
  ["desktop", YearlySwitch],
  ["phone", YearlySwitchGroup],
])("%s", (_face, Face) => {
  const render = () => act(() => root.render(h(Face)));

  it("says price, timing and what it cannot know before leaving", async () => {
    render();
    expect(view()).toBe("offer");
    expect(host.textContent).toContain("$59 a year");

    await click("Switch to yearly");
    expect(view()).toBe("confirm");
    expect(host.textContent).toContain("You pay $7 a month now.");
    expect(host.textContent).toContain("renews every year until you cancel");
    expect(host.textContent).toContain("Right away");
    expect(host.textContent).toContain("prorated");
    expect(host.textContent).toContain("can't show the exact charge");
    expect(mockPortal).not.toHaveBeenCalled();
  });

  it("opens Creem once on a double click", async () => {
    mockPortal.mockReturnValue(new Promise(() => undefined));
    render();
    await click("Switch to yearly");
    const go = button("Continue to Creem");
    await act(async () => {
      go.click();
      go.click();
    });
    expect(mockPortal).toHaveBeenCalledTimes(1);
    expect(view()).toBe("opening");
  });

  it("keeps the error when the tab is seen again before the link arrives", async () => {
    let answer: (r: { ok: false; error: string }) => void = () => undefined;
    mockPortal.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    render();
    await click("Switch to yearly");
    await click("Continue to Creem");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(view()).toBe("opening");

    await act(async () => {
      answer({ ok: false, error: "Could not open billing management." });
    });
    expect(view()).toBe("confirm");
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not open billing management."
    );
  });

  it("shows the server's error and lets the person retry", async () => {
    mockPortal.mockResolvedValue({
      ok: false,
      error: "Could not open billing management.",
    });
    render();
    await click("Switch to yearly");
    await click("Continue to Creem");
    expect(view()).toBe("confirm");
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not open billing management."
    );
    expect(window.sessionStorage.getItem(SWITCH_MARKER)).toBeNull();
  });

  it("waits for the webhook after coming back, then says yearly", async () => {
    window.sessionStorage.setItem(SWITCH_MARKER, `${Date.now()}`);
    render();
    expect(view()).toBe("waiting");
    expect(mockRefetch).toHaveBeenCalled();

    planData = { ...monthly, kind: "yearly", yearlySwitch: null };
    render();
    expect(view()).toBe("done");
    expect(host.textContent).toContain("You're on Pro yearly");
    expect(window.sessionStorage.getItem(SWITCH_MARKER)).toBeNull();
  });

  it("moves to waiting when the page was kept and is seen again", async () => {
    render();
    await click("Switch to yearly");
    await click("Continue to Creem");
    expect(window.sessionStorage.getItem(SWITCH_MARKER)).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(view()).toBe("waiting");
  });

  it("goes back to the offer when the person did not switch", async () => {
    window.sessionStorage.setItem(SWITCH_MARKER, `${Date.now()}`);
    render();
    await click("I did not switch");
    expect(view()).toBe("offer");
  });

  it.each([
    ["past_due", "Pay the failed charge first"],
    ["cancelled", "resume it in billing first"],
    ["ended", "You can choose yearly after that"],
  ] as const)("only explains when %s", (state, line) => {
    planData = { ...monthly, yearlySwitch: state };
    render();
    expect(host.textContent).toContain(line);
    expect(host.querySelector("button")).toBeNull();
  });

  it("renders nothing with no offer (yearly, trial, Lifetime, App Store)", () => {
    planData = { ...monthly, kind: "yearly", yearlySwitch: null };
    render();
    expect(host.textContent).toBe("");
  });
});
