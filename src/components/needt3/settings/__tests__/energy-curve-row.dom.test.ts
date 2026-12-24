/**
 * @jest-environment jsdom
 */
import { act, createElement as h } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import {
  highEnergyChoice,
  highEnergyColumns,
} from "@/lib/needt3/hooks/energy-curve";
import { notify } from "@/lib/notifications";

import { PhoneEnergyCurveRow } from "../../phone/settings/EnergyCurveRow";
import { type PsPickSpec, PsProvider } from "../../phone/settings/parts";
import { EnergyCurveRow } from "../EnergyCurveRow";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mark = jest.fn();
const openPaywall = jest.fn();

jest.mock("../../ctx/PortalScope", () => ({
  useV3PortalContainer: () => document.body,
}));
jest.mock("../SettingsContext", () => ({ useMark: () => mark }));
jest.mock("../../paywall/store", () => ({
  openPaywall: (f?: string) => openPaywall(f),
}));
jest.mock("@/lib/notifications", () => ({
  notify: { error: jest.fn(), info: jest.fn(), success: jest.fn() },
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

/* ---------- the server ---------- */

let server: {
  get: number;
  chronotype: string | null;
  writeStatus: number;
  /** Set to hold a write open. */
  hold: Promise<void> | null;
  writes: { method: string; body: unknown }[];
};

const reply = (status: number, body: unknown) => ({
  ok: status < 400,
  status,
  statusText: "",
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});

beforeEach(() => {
  jest.clearAllMocks();
  server = {
    get: 200,
    chronotype: null,
    writeStatus: 200,
    hold: null,
    writes: [],
  };
  global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "GET")
      return reply(server.get, { chronotype: server.chronotype });
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    server.writes.push({ method, body });
    await server.hold;
    if (server.writeStatus >= 400)
      return reply(server.writeStatus, { error: "nope" });
    server.chronotype = method === "DELETE" ? null : body.chronotype;
    return reply(200, { chronotype: server.chronotype });
  }) as unknown as typeof fetch;
});

/* ---------- the screen ---------- */

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
let picked: PsPickSpec | null;
const upgrade = jest.fn();

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  picked = null;
});
afterEach(() => {
  act(() => root.unmount());
  client.clear();
  host.remove();
  document.body.innerHTML = "";
});

const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

async function settle() {
  for (let i = 0; i < 6; i++) await tick();
}

async function show(face: "desktop" | "phone", handSet = false) {
  const row =
    face === "desktop"
      ? h(EnergyCurveRow, { handSet })
      : h(
          PsProvider,
          {
            value: {
              pick: (spec: PsPickSpec) => (picked = spec),
              upgrade,
              leave: () => undefined,
              pill: null,
              setPill: () => undefined,
              news: () => undefined,
            },
          },
          h(PhoneEnergyCurveRow, { handSet })
        );
  act(() => root.render(h(QueryClientProvider, { client }, row)));
  await settle();
}

const trigger = () =>
  host.querySelector<HTMLButtonElement>(
    'button[aria-label="Morning or night person"]'
  )!;
const shownValue = () => trigger().textContent;

async function choose(word: string) {
  act(() => {
    trigger().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
    );
  });
  const item = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
  ].find((el) => el.textContent === word)!;
  act(() => item.click());
  await settle();
}

describe("high-energy hours beside the choice", () => {
  const saved = { highEnergyStart: 13, highEnergyEnd: 16 };

  it("is unchanged while nothing is chosen", () => {
    const choice = highEnergyChoice({}, false);
    expect(choice.value).toBe("9-12");
    expect(choice.options.map((o) => o[0])).not.toContain("unset");
  });

  it("says Not set, not the morning, once a choice is made", () => {
    const choice = highEnergyChoice({}, true);
    expect(choice.value).toBe("unset");
    expect(choice.options[0]).toEqual(["unset", "Not set"]);
  });

  it("lets hours set by hand be cleared again", () => {
    expect(highEnergyChoice(saved, true).value).toBe("13-16");
    expect(highEnergyColumns("unset")).toEqual({
      highEnergyStart: null,
      highEnergyEnd: null,
    });
    expect(highEnergyColumns("13-16")).toEqual(saved);
  });
});

describe("chronotype row, desktop", () => {
  it("is not drawn while the flag is off (404)", async () => {
    server.get = 404;
    await show("desktop");
    expect(host.textContent).toBe("");
  });

  it("is not drawn when the read fails", async () => {
    server.get = 400;
    await show("desktop");
    expect(host.textContent).toBe("");
  });

  it("is locked on Free, and the PRO pill opens the paywall", async () => {
    server.get = 403;
    await show("desktop");
    expect(host.textContent).toContain("Part of Pro.");
    expect(trigger().disabled).toBe(true);
    act(() =>
      host.querySelector<HTMLElement>('[data-pro-badge="locked"]')!.click()
    );
    expect(openPaywall).toHaveBeenCalledWith("the energy curve");
  });

  it("shows nothing chosen, saves a choice and clears it", async () => {
    await show("desktop");
    expect(shownValue()).toBe("Not set");
    expect(host.textContent).toContain("lean to the hours that suit you");

    await choose("Night owl");
    expect(server.writes).toEqual([
      { method: "PUT", body: { chronotype: "owl" } },
    ]);
    expect(shownValue()).toBe("Night owl");
    expect(host.textContent).toContain("lean to 15\u201320");
    expect(mark).toHaveBeenCalledTimes(1);

    await choose("Not set");
    expect(server.writes[1]).toEqual({ method: "DELETE", body: null });
    expect(shownValue()).toBe("Not set");
  });

  it("shows the saved choice", async () => {
    server.chronotype = "lark";
    await show("desktop");
    expect(shownValue()).toBe("Morning person");
    expect(host.textContent).toContain("lean to 06\u201310");
  });

  it("writes nothing when the chosen one is picked again", async () => {
    server.chronotype = "neutral";
    await show("desktop");
    await choose("In between");
    expect(server.writes).toEqual([]);
    expect(mark).not.toHaveBeenCalled();
  });

  it("is off while saving", async () => {
    let release = () => {};
    server.hold = new Promise<void>((r) => (release = r));
    await show("desktop");
    await choose("Night owl");
    expect(shownValue()).toBe("Night owl");
    expect(trigger().disabled).toBe(true);
    await act(async () => release());
    await settle();
    expect(trigger().disabled).toBe(false);
  });

  it("puts the old value back and says so when saving fails", async () => {
    server.chronotype = "lark";
    server.writeStatus = 500;
    await show("desktop");
    await choose("Night owl");
    expect(shownValue()).toBe("Morning person");
    expect(notify.error).toHaveBeenCalledWith(
      "Could not save that choice. Your change was reverted."
    );
    expect(mark).not.toHaveBeenCalled();
  });

  it("says that hours set by hand win", async () => {
    server.chronotype = "owl";
    await show("desktop", true);
    expect(host.textContent).toContain(
      "Your own high-energy hours win, so this is not used."
    );
    expect(host.textContent).not.toContain("lean to");
  });
});

describe("chronotype row, phone", () => {
  const row = () =>
    host.querySelector<HTMLElement>("[data-ps-energy-curve]") as HTMLElement;

  it("is not drawn while the flag is off", async () => {
    server.get = 404;
    await show("phone");
    expect(host.textContent).toBe("");
  });

  it("is locked on Free and opens the paywall", async () => {
    server.get = 403;
    await show("phone");
    expect(row().dataset.psEnergyCurve).toBe("locked");
    act(() => row().click());
    expect(upgrade).toHaveBeenCalledWith("the energy curve");
    expect(picked).toBeNull();
  });

  it("picks, saves and clears through the picker sheet", async () => {
    await show("phone", false);
    expect(row().textContent).toContain("Not set");
    act(() => row().click());
    expect(picked!.options.map((o) => o[1])).toEqual([
      "Not set",
      "Morning person",
      "In between",
      "Night owl",
    ]);
    await act(async () => picked!.onChange("neutral"));
    await settle();
    expect(row().textContent).toContain("In between");
    act(() => row().click());
    await act(async () => picked!.onChange("none"));
    await settle();
    expect(server.writes.map((w) => w.method)).toEqual(["PUT", "DELETE"]);
    expect(row().textContent).toContain("Not set");
  });

  it("says that hours set by hand win", async () => {
    await show("phone", true);
    expect(row().textContent).toContain("Your own high-energy hours win");
  });
});
