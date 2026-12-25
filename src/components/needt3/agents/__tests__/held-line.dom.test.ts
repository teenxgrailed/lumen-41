/**
 * @jest-environment jsdom
 *
 * Who holds an item, in the row and in its details: nobody once it is finished
 * (the data keeps the last holder, with no expiry, which read "until never"),
 * and the hub's ISO stamps read like every other time on the screen.
 */
import { act, createElement as h } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import { eventWords, shortWhen } from "../AgParts";
import { type HubItemRow, NO_FILTERS, TasksTab } from "../TasksTab";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../paywall/Pro", () => ({
  ProGate: ({ children }: { children: unknown }) => children,
  ProLimit: () => null,
  useIsPro: () => true,
}));
jest.mock("@/components/ui/needt-picker", () => ({ NeedtPicker: () => null }));
jest.mock("../ItemFiles", () => ({ ItemFiles: () => null }));
jest.mock("@/lib/needt3/hooks/core", () => ({
  fetchJson: jest.fn(() => Promise.resolve({ recurrences: [] })),
  sendJson: jest.fn(() => new Promise(() => undefined)),
}));

const STAMP = "2026-12-20T14:05:00.000Z";

const item = (over: Partial<HubItemRow>): HubItemRow =>
  ({
    id: "i1",
    title: "Draft the launch notes",
    goal: "Write them.",
    doneCriteria: "Written",
    context: "",
    risks: [],
    approvals: [],
    criteria: [],
    status: "done",
    assignee: "any",
    heldBy: { name: "Claude" },
    leaseExpiresAt: null,
    leaseExpired: false,
    updatedAt: STAMP,
    latestEvent: null,
    events: [
      {
        at: STAMP,
        type: "claimed",
        message: `Claimed until ${STAMP}.`,
        actor: { kind: "agent", name: "Claude" },
      },
    ],
    ...over,
  }) as HubItemRow;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function openRow(row: HubItemRow) {
  act(() =>
    root.render(
      h(
        QueryClientProvider,
        { client: new QueryClient() },
        h(TasksTab, {
          items: [row],
          filters: NO_FILTERS,
          focusId: row.id,
          onClearFocus: () => undefined,
          archived: false,
          onArchived: () => undefined,
          run: async () => undefined,
          markSeen: async () => undefined,
          onReset: () => undefined,
        })
      )
    )
  );
  return host.textContent ?? "";
}

it("names no holder on a finished item", () => {
  for (const status of ["done", "failed", "cancelled"]) {
    const text = openRow(item({ status }));
    expect(text).not.toContain("never");
    expect(text).not.toContain("Held");
  }
});

it("leaves out 'until' on a live item with no expiry", () => {
  const text = openRow(item({ status: "claimed" }));
  expect(text).toContain("Held by Claude");
  expect(text).not.toContain("until never");
  expect(text).not.toContain("Claude until");
});

it("says until when on a live item with an expiry", () => {
  const text = openRow(item({ status: "in_progress", leaseExpiresAt: STAMP }));
  expect(text).toContain(`Held by Claude until ${shortWhen(STAMP)}`);
});

it("writes the history's stamps like the rest of the screen", () => {
  const text = openRow(item({}));
  expect(text).toContain(`Claimed until ${shortWhen(STAMP)}.`);
  expect(text).not.toContain(STAMP);
});

it("puts one full stop between the parts of the row, whatever they end with", () => {
  const ends = [
    "",
    ".",
    "?",
    "!",
    "…",
    '."',
    ".“",
    ".»",
    ".`",
    ".**",
    "。",
    ":",
  ];
  const flags = [false, true];
  for (const end of ends)
    for (const held of flags)
      for (const noCapableAgent of flags)
        for (const blocked of flags)
          for (const stale of flags) {
            openRow(
              item({
                status: "in_progress",
                heldBy: held ? { name: "Claude" } : null,
                leaseExpiresAt: held ? STAMP : null,
                noCapableAgent,
                blockedBy: blocked ? ["a", "b"] : [],
                stale,
                latestEvent: {
                  at: STAMP,
                  type: "progress",
                  message: `Drafting${end}`,
                  actor: { kind: "agent", name: "Claude" },
                },
              } as unknown as Partial<HubItemRow>)
            );
            const rest = [
              held && `Held by Claude until ${shortWhen(STAMP)}`,
              noCapableAgent && "No capable agent",
              blocked && "Waiting on 2",
              stale && "No update for over 4 hours",
            ].filter(Boolean);
            // A colon gives way to the full stop; on its own it stays.
            const first = !rest.length
              ? `Claude: Drafting${end} `.trim()
              : end === "" || end === ":"
                ? "Claude: Drafting."
                : `Claude: Drafting${end}`;
            expect(host.querySelector(".ag-tt-sub")?.textContent).toBe(
              [first, rest.join(". ")].filter(Boolean).join(" ")
            );
          }
});

it("says the event's kind, not a bare name, when its message is empty", () => {
  for (const message of ["", "  "]) {
    openRow(
      item({
        status: "claimed",
        latestEvent: {
          at: STAMP,
          type: "lease_renewed",
          message,
          actor: { kind: "agent", name: "Claude" },
        },
      } as unknown as Partial<HubItemRow>)
    );
    expect(host.querySelector(".ag-tt-sub")?.textContent).toBe(
      "Claude: lease renewed. Held by Claude"
    );
  }
});

it("leaves a stamp inside a URL or a name as it was written", () => {
  for (const text of [
    `https://ci.example/runs/${STAMP}`,
    `https://ci.example/runs/${STAMP}/log`,
    `https://ci.example/log?since=${STAMP}&all=1`,
    `backup-${STAMP}.tar`,
    `run_${STAMP}`,
    `${STAMP}.json`,
  ])
    expect(eventWords(`See ${text} now`)).toBe(`See ${text} now`);
});

it("still rewrites a stamp that stands on its own", () => {
  const when = shortWhen(STAMP);
  for (const [before, after] of [
    ["", ""],
    ["Until ", "."],
    ["Due (", ")."],
    ['At "', '",'],
    ["**", "**"],
    ["From ", "—then"],
  ])
    expect(eventWords(`${before}${STAMP}${after}`)).toBe(
      `${before}${when}${after}`
    );
  expect(eventWords(`${STAMP} ${STAMP}`)).toBe(`${when} ${when}`);
});

it("shows the year only when it is not this year", () => {
  const year = new Date().getFullYear();
  expect(shortWhen(`${year}-03-05T10:00:00.000Z`)).not.toContain(String(year));
  expect(shortWhen("2001-03-05T10:00:00.000Z")).toMatch(
    /^5 Mar 2001, \d{2}:00$/
  );
});
