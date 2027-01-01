/**
 * @jest-environment jsdom
 *
 * The browser's Back, a reload and a closed tab must not cost a visitor the
 * week they were planning.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { openingAnswers } from "@/lib/onboarding/answers";

import { Ob3Flow } from "../Ob3Flow";
import { commitWeek, fetchPlan, registerEmail } from "../ob3-api";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/styles/onboarding/ob3-desk.css", () => ({}));
jest.mock("@/styles/onboarding/ob3.css", () => ({}));
jest.mock("@/styles/onboarding-entry.css", () => ({}));
jest.mock("@/lib/needt3/fonts", () => ({ V3_FONT_CLASSES: "" }));
jest.mock("next-auth/react", () => ({ signIn: jest.fn(async () => ({})) }));
jest.mock("../WarmApp", () => ({ WarmApp: () => null }));
jest.mock("../Ob3Sky", () => ({ Ob3Sky: () => null }));
jest.mock("@/components/needt3/phone/auth/BarStyleStep", () => ({
  BarStyleStep: () => null,
}));
jest.mock("../ob3-api", () => ({
  startGift: jest.fn(async () => ({ started: false, used: false })),
  checkoutState: jest.fn(async () => ({
    available: false,
    trialDays: { month: null, year: null },
  })),
  accountFacts: jest.fn(async () => null),
  browserZone: () => "UTC",
  fetchPlan: jest.fn(() => new Promise(() => undefined)),
  saveAnswersRemote: jest.fn(async () => undefined),
  signInProviders: jest.fn(async () => []),
  publicSignupOpen: jest.fn(async () => true),
  registerEmail: jest.fn(async () => undefined),
  emailVerified: jest.fn(async () => false),
  fetchSavedAnswers: jest.fn(async () => null),
  commitWeek: jest.fn(() => new Promise(() => undefined)),
}));

let host: HTMLDivElement;
let root: Root;

const mount = async (startStep?: string) => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(h(Ob3Flow, { session: null, startStep }));
  });
};
const unmount = () => {
  act(() => root.unmount());
  host.remove();
};
const step = () => host.querySelector(".ob3")!.getAttribute("data-step");
const tap = (label: string) =>
  act(async () => {
    (
      Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === label || b.ariaLabel === label
      ) as HTMLButtonElement
    ).click();
  });
const forward = () =>
  act(async () => host.querySelector<HTMLButtonElement>(".ob3-cta")!.click());
const type = (el: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
const browserBack = () =>
  act(async () => {
    const walked = new Promise((r) =>
      window.addEventListener("popstate", r, { once: true })
    );
    window.history.back();
    await walked;
  });

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.history.pushState(null, "", "/start");
});
afterEach(unmount);

it("Back goes to the screen before, and the address names the screen", async () => {
  await mount();
  await forward();
  await forward();
  expect(step()).toBe("cats");
  expect(window.location.search).toBe("?step=cats");
  await browserBack();
  expect(step()).toBe("name");
  await browserBack();
  expect(step()).toBe("welcome");
});

const PLAN = {
  tasks: [],
  weekStart: "2027-01-04",
  days: [{ day: 0, short: "Mon", long: "Monday", n: 4, mon: "Jan" }],
  events: [],
  placed: [],
  left: [],
  stats: {
    eventCount: 0,
    freeBefore: 0,
    freeAfter: 0,
    planned: 0,
    lunches: 0,
    instances: 0,
    splitTasks: 0,
    maxRepeatPerDay: 0,
    byArea: {},
  },
  steps: Array.from({ length: 7 }, (_, i) => [`Line ${i}`, "done"]),
  range: { lo: 9, hi: 18 },
  source: "sample",
  calendarName: null,
};

it("the week plans for two seconds on its own screen, once", async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(fetchPlan).mockResolvedValue(PLAN as never);
    await mount("calendar");
    await forward();
    expect(window.location.search).toBe("?step=week");
    expect(step()).toBe("thinking");
    expect(host.querySelector(".ob3-cta")).toBeNull();
    for (const ms of [1750, 250])
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
      });
    expect(step()).toBe("week");
    // On to the reminders and back: the plan is still there.
    await forward();
    expect(step()).toBe("notify");
    await tap("Back");
    expect(step()).toBe("week");
    await tap("Back");
    expect(step()).toBe("calendar");
    // The answers may have changed: it plans again.
    await forward();
    expect(step()).toBe("thinking");
  } finally {
    jest
      .mocked(fetchPlan)
      .mockImplementation(() => new Promise(() => undefined));
    jest.useRealTimers();
  }
});

it("a closed tab: the answers and the place are still there", async () => {
  await mount();
  await tap("Get started");
  await type(host.querySelector("input")!, "Anna");
  await tap("Hi, Anna");
  await tap("Continue");
  expect(step()).toBe("tasks");
  unmount();
  window.sessionStorage.clear();
  await mount();
  expect(step()).toBe("tasks");
  await tap("Back");
  await tap("Back");
  expect(host.querySelector("input")!.value).toBe("Anna");
});

it("an address that names a screen wins over the place they left", async () => {
  await mount();
  await tap("Get started");
  await type(host.querySelector("input")!, "Anna");
  unmount();
  window.sessionStorage.clear();
  await mount("account");
  expect(step()).toBe("account");
});

it("answers older than a day are forgotten", async () => {
  window.localStorage.setItem(
    "ob3-draft-visitor",
    JSON.stringify({
      a: { ...openingAnswers(), name: "Anna" },
      step: "tasks",
      expires: Date.now() - 1,
    })
  );
  await mount();
  expect(step()).toBe("welcome");
  expect(window.localStorage.getItem("ob3-draft-visitor")).toBeNull();
});

it("making an account removes the visitor's copy, and Back skips the form", async () => {
  await mount("notify");
  await tap("Not now");
  expect(window.localStorage.getItem("ob3-draft-visitor")).not.toBeNull();
  await tap("Continue with email");
  await act(async () =>
    (host.querySelector('input[type="checkbox"]') as HTMLInputElement).click()
  );
  await type(host.querySelector('input[type="email"]')!, "a@example.com");
  await type(host.querySelector('input[type="password"]')!, "long enough 1");
  await tap("Create account");
  expect(registerEmail).toHaveBeenCalled();
  expect(step()).toBe("verify");
  expect(window.localStorage.getItem("ob3-draft-visitor")).toBeNull();
  await browserBack();
  expect(step()).toBe("notify");
  await tap("Not now");
  expect(step()).toBe("verify");
});

it("Back does not leave while the week is being written", async () => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const session = { userId: "u1", verified: true, email: "a@example.com" };
  await act(async () => {
    root.render(h(Ob3Flow, { session, startStep: "plans" }));
  });
  window.history.pushState({ ob3: "plans" }, "", "/start?step=plans");
  await tap("Continue without a subscription");
  expect(step()).toBe("opening");
  expect(window.location.search).toBe("?step=plans");
  await browserBack();
  expect(step()).toBe("opening");
  expect(window.location.search).toBe("?step=plans");
});

describe("once the week is written", () => {
  const session = { userId: "u1", verified: true, email: "a@example.com" };
  const answers = { ...openingAnswers(), name: "Anna" };
  const mountSignedIn = async (startStep?: string) => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root.render(h(Ob3Flow, { session, startStep }));
    });
  };
  const write = async () => {
    window.sessionStorage.setItem(
      "ob3-draft",
      JSON.stringify({ a: answers, billing: "year", planSel: "none" })
    );
    jest
      .mocked(commitWeek)
      .mockResolvedValue({ tasks: 1, nextWeek: false } as never);
    await mountSignedIn("plans");
    await tap("Continue without a subscription");
    expect(step()).toBe("opening");
  };
  const copies = () => [
    window.sessionStorage.getItem("ob3-draft"),
    window.localStorage.getItem("ob3-draft-owned"),
    window.localStorage.getItem("ob3-draft-visitor"),
  ];

  it("Back from the next page brings no draft to life and writes nothing", async () => {
    await write();
    expect(copies()).toEqual([null, null, null]);
    const writes = jest.mocked(commitWeek).mock.calls.length;
    unmount();
    // The entry left behind is the last choice, loaded again.
    await mountSignedIn("plans");
    expect(step()).toBe("plans");
    expect(copies()).toEqual([null, null, null]);
    expect(commitWeek).toHaveBeenCalledTimes(writes);
  });

  it("the page restored as it was left shows the last choice, not the end", async () => {
    await write();
    const event = new Event("pageshow");
    Object.defineProperty(event, "persisted", { value: true });
    await act(async () => {
      window.dispatchEvent(event);
    });
    expect(step()).toBe("plans");
  });

  it("the bare address starts anew and keeps answers again", async () => {
    await write();
    unmount();
    await mountSignedIn();
    await forward();
    await type(host.querySelector("input")!, "Bea");
    expect(copies()[0]).toContain("Bea");
  });
});

it.each(["google", "apple"])(
  "back from %s with an account: the visitor's copy is gone, the answers stay",
  async (provider) => {
    await mount("notify");
    await tap("Not now");
    expect(window.localStorage.getItem("ob3-draft-visitor")).not.toBeNull();
    unmount();
    // The provider returns to this tab, with a session.
    window.history.pushState(null, "", `/start?step=verify&acct=${provider}`);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root.render(
        h(Ob3Flow, {
          session: { userId: "u1", verified: true, email: "a@example.com" },
          startStep: "verify",
        })
      );
    });
    expect(window.localStorage.getItem("ob3-draft-visitor")).toBeNull();
    const own = JSON.parse(window.localStorage.getItem("ob3-draft-owned")!);
    expect(own).toMatchObject({
      email: "a@example.com",
      a: { reminders: "off" },
    });
  }
);

it("an account made with an emailed code: the setup opens without the visitor's copy", async () => {
  await mount("notify");
  await tap("Not now");
  unmount();
  window.sessionStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      h(Ob3Flow, {
        session: { userId: "u1", verified: true, email: "a@example.com" },
      })
    );
  });
  expect(step()).toBe("welcome");
  expect(window.localStorage.getItem("ob3-draft-visitor")).toBeNull();
});
