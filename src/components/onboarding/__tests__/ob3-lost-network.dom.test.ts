/**
 * @jest-environment jsdom
 *
 * The network goes away for a few seconds: the flow asks again by itself and
 * never reads "no answer" as "sign-up is closed".
 */
import { act } from "react";

import { openingAnswers } from "@/lib/onboarding/answers";

import { host, mount, tap, unmount } from "./ob3-harness";

jest.mock("@/styles/onboarding/ob3-desk.css", () => ({}));
jest.mock("@/styles/onboarding/ob3.css", () => ({}));
jest.mock("@/styles/onboarding-entry.css", () => ({}));
jest.mock("@/lib/needt3/fonts", () => ({ V3_FONT_CLASSES: "" }));
jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("../WarmApp", () => ({ WarmApp: () => null }));
jest.mock("../Ob3Sky", () => ({ Ob3Sky: () => null }));

let online = false;
const asked: string[] = [];
let refusal: { status: number; error: string } | null = null;

const answer = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
});

beforeEach(() => {
  jest.useFakeTimers();
  window.sessionStorage.clear();
  window.localStorage.clear();
  /* A line placed before: there is something to plan. */
  window.sessionStorage.setItem(
    "ob3-draft",
    JSON.stringify({
      a: {
        ...openingAnswers(),
        own: [
          {
            id: "own1",
            area: "home",
            title: "Call the landlord",
            minutes: 30,
            rep: 1,
          },
        ],
      },
    })
  );
  online = false;
  refusal = null;
  asked.length = 0;
  global.fetch = jest.fn(async (url: string) => {
    asked.push(url);
    if (!online) throw new TypeError("Failed to fetch");
    if (url.includes("public-signup")) return answer({ enabled: true });
    if (url.includes("providers")) return answer({ google: {} });
    if (refusal)
      return answer({ error: refusal.error }, refusal.status as number);
    return answer({ plan: null });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  unmount();
  jest.useRealTimers();
});

const wait = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
const alert = () => host.querySelector('[role="alert"]');
const plans = () => asked.filter((u) => u.includes("onboarding/plan")).length;

it("sign-up stays open while there is no answer, and Google appears later", async () => {
  await mount("account");
  await wait(5000);
  expect(host.textContent).not.toContain("New accounts are closed");
  expect(host.textContent).toContain("Continue with email");
  online = true;
  await wait(8000);
  expect(host.textContent).toContain("Continue with Google");
});

it("asks at once when the network is back", async () => {
  await mount("account");
  await wait(3500);
  const before = asked.length;
  online = true;
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    await jest.advanceTimersByTimeAsync(0);
  });
  expect(asked.length).toBeGreaterThan(before);
  expect(host.textContent).toContain("Continue with Google");
});

it("the plan is asked for again without a tap, in plain words", async () => {
  await mount("week");
  expect(alert()).toBeNull();
  await wait(1100);
  expect(alert()?.textContent).toContain("No connection");
  const before = plans();
  online = true;
  await wait(2100);
  expect(plans()).toBe(before + 1);
  expect(alert()).toBeNull();
});

it("a refused plan says why and waits for Try again", async () => {
  online = true;
  refusal = { status: 429, error: "Too many requests." };
  await mount("week");
  await wait(0);
  expect(alert()?.textContent).toContain("Too many requests.");
  await wait(20_000);
  expect(plans()).toBe(1);
  refusal = null;
  await tap("Try again");
  await wait(0);
  expect(plans()).toBe(2);
  expect(alert()).toBeNull();
});
