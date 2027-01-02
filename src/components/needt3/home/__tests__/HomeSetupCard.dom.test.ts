/**
 * @jest-environment jsdom
 *
 * Home's setup card: which rows a new account sees, that nothing is drawn (or
 * asked for) when it should not be, and that each button runs the action the
 * app already has.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { HomeSetupCard, offersSetup } from "../HomeSetupCard";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

let settings: Record<string, unknown> | undefined;
let connections: { isPending: boolean; data?: { kind: string }[] };
let push: { state: string; actions: unknown[] };
let ai: { failed: boolean; apps: unknown[] | null; tokens: unknown[] | null };
let plan: { isPending: boolean; data?: Record<string, unknown> };
let store = false;

const routerPush = jest.fn();
const enable = jest.fn();
const openPaywall = jest.fn();
const asked = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
}));
jest.mock("@/lib/needt3/hooks/settings", () => ({
  useSettings: () => ({ data: settings }),
  useTimeZone: () => "UTC",
}));
jest.mock("@/lib/needt3/hooks/connections", () => ({
  useConnections: () => {
    asked("connections");
    return connections;
  },
}));
jest.mock("@/lib/needt3/hooks/push-row", () => ({
  usePushRow: () => {
    asked("push");
    return push;
  },
}));
jest.mock("../../connections/useMcpConnect", () => ({
  useMcpConnect: () => {
    asked("ai");
    return ai;
  },
}));
jest.mock("@/lib/needt3/hooks/plan", () => ({
  usePlan: () => {
    asked("plan");
    return plan;
  },
}));
jest.mock("@/lib/use-store-distribution", () => ({
  useStoreDistribution: () => store,
  useStoreResolved: () => true,
}));
jest.mock("../../paywall/store", () => ({
  openPaywall: (...a: unknown[]) => openPaywall(...a),
}));

const pushOff = () => ({
  state: "off",
  actions: [{ key: "enable", onClick: enable, disabled: false }],
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  jest.clearAllMocks();
  settings = { createdAt: ago(1), onboardingCompletedAt: ago(1) };
  connections = { isPending: false, data: [] };
  push = pushOff();
  ai = { failed: false, apps: [], tokens: [] };
  plan = {
    isPending: false,
    data: { kind: "trial", trialEndsAt: "2027-01-15T12:00:00.000Z" },
  };
  store = false;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const mount = () => act(async () => root.render(h(HomeSetupCard)));
const rows = () =>
  Array.from(host.querySelectorAll<HTMLElement>("[data-setup-row]")).map(
    (b) => b.dataset.setupRow
  );
const press = (id: string) =>
  act(async () =>
    host.querySelector<HTMLButtonElement>(`[data-setup-row="${id}"]`)!.click()
  );

it("shows the four rows of a new account, each button named", async () => {
  await mount();
  expect(rows()).toEqual(["calendar", "reminders", "ai", "plan"]);
  expect(host.textContent).toContain("Pro until Jan 15");
  expect(
    Array.from(host.querySelectorAll("button")).map((b) =>
      b.getAttribute("aria-label")
    )
  ).toEqual([
    "Connect your calendar",
    "Turn on reminders",
    "Connect your AI",
    "See plans",
  ]);
});

it("runs the app's own action from each button", async () => {
  await mount();
  await press("calendar");
  expect(routerPush).toHaveBeenLastCalledWith("/connections");
  await press("reminders");
  expect(enable).toHaveBeenCalledTimes(1);
  await press("ai");
  expect(routerPush).toHaveBeenLastCalledWith("/connections#ai");
  await press("plan");
  expect(openPaywall).toHaveBeenCalledTimes(1);
});

it("drops a finished row and keeps the others", async () => {
  connections.data = [{ kind: "calendar" }];
  await mount();
  expect(rows()).toEqual(["reminders", "ai", "plan"]);
});

it("does not count mail or an integration as a calendar", async () => {
  connections.data = [{ kind: "mail" }, { kind: "integration" }];
  await mount();
  expect(rows()).toContain("calendar");
});

it.each(["on", "unsupported", "needs-install", "unconfigured", "blocked"])(
  "has no reminders row when push is %s",
  async (state) => {
    push = { state, actions: [] };
    await mount();
    expect(rows()).toEqual(["calendar", "ai", "plan"]);
  }
);

it("has no AI row once an app or a token is there", async () => {
  ai = { failed: false, apps: [{}], tokens: null };
  await mount();
  expect(rows()).not.toContain("ai");
  ai = { failed: false, apps: [], tokens: [{}] };
  await mount();
  expect(rows()).not.toContain("ai");
});

it("leaves the AI row out when its read failed", async () => {
  ai = { failed: true, apps: [], tokens: null };
  await mount();
  expect(rows()).toEqual(["calendar", "reminders", "plan"]);
});

it("offers plans only during a trial, and never in a store build", async () => {
  plan = { isPending: false, data: { kind: "free", trialEndsAt: ago(1) } };
  await mount();
  expect(rows()).not.toContain("plan");
  plan = {
    isPending: false,
    data: { kind: "trial", trialEndsAt: "2027-01-15T12:00:00.000Z" },
  };
  store = true;
  await mount();
  expect(rows()).not.toContain("plan");
});

it("is not there once everything is done", async () => {
  connections.data = [{ kind: "calendar" }];
  push = { state: "on", actions: [] };
  ai = { failed: false, apps: [{}], tokens: [] };
  plan = { isPending: false, data: { kind: "yearly" } };
  await mount();
  expect(host.innerHTML).toBe("");
});

it.each([
  ["connections", () => (connections = { isPending: true })],
  ["push", () => (push = { state: "loading", actions: [] })],
  ["the AI list", () => (ai = { failed: false, apps: null, tokens: null })],
  ["the tokens", () => (ai = { failed: false, apps: [], tokens: null })],
  ["the plan", () => (plan = { isPending: true })],
])("draws nothing while %s loads", async (_name, loading) => {
  loading();
  await mount();
  expect(host.innerHTML).toBe("");
});

it.each([
  ["the settings load", undefined],
  ["older than 14 days", { createdAt: ago(15), onboardingCompletedAt: ago(1) }],
  ["not onboarded", { createdAt: ago(1), onboardingCompletedAt: null }],
])("draws and asks nothing when %s", async (_name, value) => {
  settings = value;
  await mount();
  expect(host.innerHTML).toBe("");
  expect(asked).not.toHaveBeenCalled();
});

it("counts the 14 days from when the account was made", () => {
  const now = new Date("2027-01-15T12:00:00Z");
  const done = "2027-01-01T12:00:00Z";
  const at = (createdAt: string) =>
    offersSetup({ createdAt, onboardingCompletedAt: done }, now);
  expect(at("2027-01-01T12:00:01Z")).toBe(true);
  expect(at("2027-01-01T12:00:00Z")).toBe(false);
});
