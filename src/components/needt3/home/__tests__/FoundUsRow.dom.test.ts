/**
 * @jest-environment jsdom
 *
 * "Where did you find Needt?" on Home: gone after Skip or an answer, and never
 * on screen together with another first-day card.
 */
import { act, createElement as h } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import { FoundUsRow } from "../FoundUsRow";
import { OnboardingResumeProvider } from "../OnboardingResumeBanner";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const sent = jest.fn();
let serverAsk = true;
jest.mock("@/lib/needt3/hooks/core", () => ({
  fetchJson: async () => ({ ask: serverAsk }),
  sendJson: async (_url: string, _method: string, body: unknown) => {
    sent(body);
    return { ok: true };
  },
}));

let sample: { present: boolean } | undefined;
let demoPending = false;
let hint: string | null = null;
let starter = { show: false, hold: false };
jest.mock("@/lib/needt3/hooks/sample", () => ({
  useSampleStatus: () => ({ data: sample }),
}));
jest.mock("@/lib/needt3/hooks/first-replan", () => ({
  useFirstReplanDemo: () => ({ isPending: demoPending }),
  useFirstReplanHints: () => ({ current: hint }),
}));
jest.mock("../../starter-game/StarterGameSlot", () => ({
  useStarterGameCard: () => starter,
}));

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
beforeEach(() => {
  jest.clearAllMocks();
  serverAsk = true;
  sample = { present: false };
  demoPending = false;
  hint = null;
  starter = { show: false, hold: false };
  client = new QueryClient();
  // in the document: jsdom submits a form only there
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  client.clear();
  host.remove();
});

const settle = () => act(() => new Promise((r) => setTimeout(r, 10)));
async function mount(blocked = false, resume: string | null = null) {
  await act(async () =>
    root.render(
      h(
        QueryClientProvider,
        { client },
        h(OnboardingResumeProvider, {
          href: resume,
          children: h(FoundUsRow, { blocked }),
        })
      )
    )
  );
  await settle();
}
const row = () => host.querySelector("[data-hd-found-us]");
const press = async (selector: string) => {
  await act(async () => host.querySelector<HTMLElement>(selector)!.click());
  await settle();
};

it("asks, records that it was shown, and offers the eight choices", async () => {
  await mount();
  expect(row()!.textContent).toContain("Where did you find Needt?");
  expect(host.querySelectorAll("[data-found-choice]")).toHaveLength(8);
  expect(sent.mock.calls).toEqual([[{ action: "seen" }]]);
});

it("draws nothing when the server says not to ask", async () => {
  serverAsk = false;
  await mount();
  expect(row()).toBeNull();
});

it.each([
  ["Skip", "[data-found-skip]", { action: "skip" }],
  [
    "an answer",
    '[data-found-choice="reddit"]',
    { action: "answer", choice: "reddit" },
  ],
])("%s ends it for good", async (_name, selector, body) => {
  await mount();
  await press(selector);
  expect(sent).toHaveBeenLastCalledWith(body);
  expect(row()).toBeNull();
  await mount(true);
  await mount();
  expect(row()).toBeNull();
});

it("takes a short text with Other", async () => {
  await mount();
  await press('[data-found-choice="other"]');
  const input = host.querySelector("input")!;
  expect(input.maxLength).toBe(80);
  await press('button[type="submit"]');
  expect(sent).toHaveBeenLastCalledWith({
    action: "answer",
    choice: "other",
    text: undefined,
  });
  expect(row()).toBeNull();
});

it.each([
  ["another ask on the screen", () => undefined, true, null],
  ["the finish-setup banner", () => undefined, false, "/start"],
  ["the sample-day note", () => (sample = { present: true }), false, null],
  ["an unknown sample status", () => (sample = undefined), false, null],
  ["the first replan demo loading", () => (demoPending = true), false, null],
  ["a first replan hint", () => (hint = "card"), false, null],
  [
    "the starter game",
    () => (starter = { show: true, hold: false }),
    false,
    null,
  ],
  [
    "the starter game still loading",
    () => (starter = { show: false, hold: true }),
    false,
    null,
  ],
])("waits for %s", async (_name, set, blocked, resume) => {
  set();
  await mount(blocked, resume);
  expect(row()).toBeNull();
  expect(sent).not.toHaveBeenCalled();
});
