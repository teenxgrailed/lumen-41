/**
 * @jest-environment jsdom
 *
 * One calendar account's switches: each calendar on or off, and for Google
 * whether scheduled tasks are written back, which asks before it removes.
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

let push: { pushTasksToCalendar: boolean; pushTasksFeedId: string | null };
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
    return answer(200, url === "/api/feeds" ? feeds : push);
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

async function draw(accountId = "acc", google = true) {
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
        h(V3PortalScope, null, h(CalendarSources, { accountId, google }))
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
const button = (text: string) =>
  [...box.querySelectorAll("button")].find((b) => b.textContent === text) ??
  null;

beforeEach(() => {
  push = { pushTasksToCalendar: true, pushTasksFeedId: "own" };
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

  it("says what the Google switch does", async () => {
    await draw();
    expect(box.textContent).toContain(
      "Needt writes your planned tasks there as events."
    );
  });

  it("asks in the row before removing the blocks from Google", async () => {
    await draw();
    await click(sw("Show tasks in Google Calendar"));
    expect(writes).toEqual([]);
    expect(box.textContent).toContain(
      "Remove Needt's task blocks from Google Calendar?"
    );
    await click(button("Keep"));
    expect(writes).toEqual([]);
    await click(sw("Show tasks in Google Calendar"));
    await click(button("Remove"));
    expect(writes).toEqual([
      {
        url: "/api/auto-schedule-settings",
        body: { pushTasksToCalendar: false, pushTasksFeedId: "own" },
      },
    ]);
  });

  it("turns on into the account's own calendar", async () => {
    push = { pushTasksToCalendar: false, pushTasksFeedId: null };
    await draw();
    await click(sw("Show tasks in Google Calendar"));
    expect(writes[0].body).toEqual({
      pushTasksToCalendar: true,
      pushTasksFeedId: "own",
    });
  });

  it("offers no task blocks outside Google", async () => {
    await draw("icloud", false);
    expect(sw("Show Home")?.checked).toBe(true);
    expect(sw("Show tasks in Google Calendar")).toBeNull();
  });
});
