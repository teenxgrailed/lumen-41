/**
 * @jest-environment jsdom
 *
 * The guest's side of a booking page: times on the guest's clock, later weeks
 * up to the page's horizon, and a plain sentence when a time has gone.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { BookingForm } from "../BookingForm";

// The picker has its own tests; here a plain list stands in for it.
jest.mock("@/components/ui/needt-picker", () => ({
  NeedtPicker: (p: {
    value: string;
    options: { value: string; label: string }[];
    onValueChange: (value: string) => void;
  }) => {
    const react = jest.requireActual("react");
    return react.createElement(
      "select",
      {
        value: p.value,
        onChange: (e: { target: { value: string } }) =>
          p.onValueChange(e.target.value),
      },
      p.options.map((o) =>
        react.createElement("option", { key: o.value, value: o.value }, o.label)
      )
    );
  },
}));

// The icon package ships ESM; only its presence matters here.
jest.mock(
  "lucide-react",
  () =>
    new Proxy(
      {},
      { get: (_, name) => (name === "__esModule" ? true : () => null) }
    )
);

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Fri 1 January 2027, 08:00 UTC.
const NOW = new Date("2027-01-01T08:00:00.000Z");
const SLOT = {
  start: "2027-01-04T09:00:00.000Z",
  end: "2027-01-04T09:30:00.000Z",
};

let slots = [SLOT];
let postStatus = 201;
const calls: string[] = [];

let root: Root;
let box: HTMLDivElement;

const settle = async () => {
  for (let i = 0; i < 5; i++)
    await act(async () => void (await Promise.resolve()));
};
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => (el as HTMLElement).click());
  await settle();
};
const button = (text: string) =>
  [...box.querySelectorAll("button")].find(
    (b) =>
      b.textContent?.trim() === text || b.getAttribute("aria-label") === text
  );
const type = (label: string, value: string) =>
  act(() => {
    const input = box.querySelector<HTMLInputElement>(
      `input[aria-label="${label}"]`
    )!;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const zoneSelect = () => box.querySelector("select")!;
const pickZone = async (zone: string) => {
  await act(async () => {
    zoneSelect().value = zone;
    zoneSelect().dispatchEvent(new Event("change", { bubbles: true }));
  });
};
const times = () =>
  [...box.querySelectorAll("button[aria-pressed]")].map((b) => b.textContent);
const clock = (timeZone: string) =>
  new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(new Date(SLOT.start));

async function draw(horizonDays = 14) {
  box = document.createElement("div");
  document.body.appendChild(box);
  root = createRoot(box);
  await act(async () => {
    root.render(h(BookingForm, { slug: "mia", horizonDays }));
  });
  await settle();
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  slots = [SLOT];
  postStatus = 201;
  calls.length = 0;
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: { randomUUID: () => "key" },
  });
  (globalThis as { fetch?: unknown }).fetch = jest.fn(
    async (url: string, init?: { method?: string }) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      const status = init?.method === "POST" ? postStatus : 200;
      return {
        ok: status < 300,
        status,
        json: async () =>
          status === 409 ? { error: "SLOT_UNAVAILABLE" } : { slots },
      };
    }
  );
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  jest.useRealTimers();
});

it("shows times on the guest's clock, and in the zone they pick", async () => {
  await draw();
  const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
  expect(zoneSelect().value).toBe(own);
  expect(times()).toEqual([clock(own)]);
  await pickZone("Asia/Tokyo");
  expect(times()).toEqual([clock("Asia/Tokyo")]);
});

it("pages through weeks up to the horizon", async () => {
  await draw(14);
  expect((button("Earlier days") as HTMLButtonElement).disabled).toBe(true);
  await click(button("Later days"));
  expect(calls.at(-1)).toContain("?from=2027-01-07");
  await click(button("Later days"));
  expect((button("Later days") as HTMLButtonElement).disabled).toBe(true);
});

it("says a taken time plainly and reads the list again", async () => {
  await draw();
  await click(box.querySelector("button[aria-pressed]"));
  await type("Your name", "Sam");
  await type("Your email", "sam@example.com");
  postStatus = 409;
  slots = [];
  await click(button("Confirm booking"));
  expect(box.textContent).toContain(
    "Someone just took this time. Pick another one."
  );
  expect(box.textContent).not.toContain("SLOT_UNAVAILABLE");
  expect(calls.filter((c) => c.startsWith("GET"))).toHaveLength(2);
  expect(times()).toEqual([]);
});
