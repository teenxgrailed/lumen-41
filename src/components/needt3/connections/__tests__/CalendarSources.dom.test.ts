/**
 * @jest-environment jsdom
 *
 * One calendar account's switches: each calendar on or off.
 */
import { act, createElement as h } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import { V3PortalScope } from "../../ctx/PortalScope";
import { CalendarSources } from "../CalendarSources";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const account = { id: "acc", provider: "GOOGLE", email: "me@example.test" };
const feeds = [
  {
    id: "own",
    type: "GOOGLE",
    name: "Me",
    url: "me@example.test",
    enabled: true,
    account,
  },
  {
    id: "team",
    type: "GOOGLE",
    name: "Team",
    url: "team@group.calendar.google.com",
    enabled: false,
    account,
  },
  {
    id: "other",
    type: "CALDAV",
    name: "Home",
    url: "https://caldav.test/home",
    enabled: true,
    account: { id: "icloud", provider: "CALDAV", email: "me@icloud.test" },
  },
];

const writes: { url: string; body: unknown }[] = [];
let failWrites = false;

// jsdom has no Response; `fetchJson` reads only these.
const answer = (status: number, body: unknown) => ({
  ok: status < 400,
  status,
  statusText: "",
  text: async () => JSON.stringify(body),
});

jest.mock("@/lib/api/resilient-fetch", () => ({
  resilientFetch: jest.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      writes.push({ url, body: JSON.parse(String(init.body)) });
      if (failWrites) return answer(500, {});
      // The server keeps it, so the next read says the same.
      const feed = feeds.find((f) => url === `/api/feeds/${f.id}`);
      if (feed)
        feed.enabled = (JSON.parse(String(init.body)) as never)["enabled"];
      return answer(200, {});
    }
    return answer(200, feeds);
  }),
}));

let root: Root;
let box: HTMLDivElement;

const settle = async () => {
  for (let i = 0; i < 5; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
};

async function draw(accountId = "acc") {
  box = document.createElement("div");
  document.body.appendChild(box);
  root = createRoot(box);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () => {
    root.render(
      h(
        QueryClientProvider,
        { client },
        h(V3PortalScope, null, h(CalendarSources, { accountId }))
      )
    );
  });
  await settle();
}

const sw = (label: string) =>
  box.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
const click = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
};

beforeEach(() => {
  writes.length = 0;
  failWrites = false;
  feeds[0].enabled = true;
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

describe("calendar switches", () => {
  it("lists this account's calendars with their state", async () => {
    await draw();
    expect(box.querySelectorAll("[data-cn-calendar]")).toHaveLength(2);
    expect(sw("Show Me")?.checked).toBe(true);
    expect(sw("Show Team")?.checked).toBe(false);
    expect(sw("Show Home")).toBeNull();
  });

  it("writes the calendar's enabled flag", async () => {
    await draw();
    await click(sw("Show Me"));
    expect(writes).toEqual([
      { url: "/api/feeds/own", body: { enabled: false } },
    ]);
    expect(sw("Show Me")?.checked).toBe(false);
  });

  it("puts the switch back when the write fails", async () => {
    failWrites = true;
    await draw();
    await click(sw("Show Me"));
    expect(sw("Show Me")?.checked).toBe(true);
  });
});

describe("an account with its own list", () => {
  it("shows only that account's calendars", async () => {
    await draw("icloud");
    expect(sw("Show Home")?.checked).toBe(true);
    expect(sw("Show Me")).toBeNull();
  });
});
