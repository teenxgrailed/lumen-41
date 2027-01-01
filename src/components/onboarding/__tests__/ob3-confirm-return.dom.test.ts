/**
 * @jest-environment jsdom
 *
 * Back from the confirmation link in a new tab: /start reads the answers this
 * browser kept for that account, asks again when there are none, and never
 * writes the opening defaults over saved answers. Nothing is sent to the
 * server for an account that has not confirmed its address.
 */
import { act, createElement as h } from "react";

import { signIn } from "next-auth/react";

import { type Root, createRoot } from "react-dom/client";

import { afterOnboardingPath } from "@/lib/auth/post-auth-path";
import { openingAnswers } from "@/lib/onboarding/answers";
import { clearUserScopedStorage } from "@/lib/pwa/offline-client";

import { Ob3Flow } from "../Ob3Flow";
import {
  commitWeek,
  emailVerified,
  fetchSavedAnswers,
  registerEmail,
  saveAnswersRemote,
} from "../ob3-api";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/styles/onboarding/ob3-desk.css", () => ({}));
jest.mock("@/styles/onboarding/ob3.css", () => ({}));
jest.mock("@/styles/onboarding-entry.css", () => ({}));
jest.mock("@/lib/needt3/fonts", () => ({ V3_FONT_CLASSES: "" }));
jest.mock("next-auth/react", () => ({ signIn: jest.fn(async () => ({})) }));
jest.mock("@/lib/auth/post-auth-path", () => ({
  afterOnboardingPath: jest.fn(() => "#asked-for"),
}));
jest.mock("../WarmApp", () => ({ WarmApp: () => null }));
jest.mock("../Ob3Sky", () => ({ Ob3Sky: () => null }));
jest.mock("@/components/needt3/phone/auth/BarStyleStep", () => ({
  BarStyleStep: () => null,
}));
jest.mock("../ob3-api", () => ({
  checkoutState: jest.fn(async () => ({
    available: false,
    trialDays: { month: null, year: null },
  })),
  accountFacts: jest.fn(async () => null),
  browserZone: () => "UTC",
  fetchPlan: jest.fn(() => new Promise(() => undefined)),
  fetchSavedAnswers: jest.fn(),
  saveAnswersRemote: jest.fn(async () => undefined),
  commitWeek: jest.fn(),
  startGift: jest.fn(async () => ({
    started: true,
    endsAt: "2099-01-01T00:00:00.000Z",
  })),
  signInProviders: jest.fn(async () => []),
  publicSignupOpen: jest.fn(async () => true),
  registerEmail: jest.fn(async () => undefined),
  emailVerified: jest.fn(async () => false),
}));

const SESSION = { userId: "u1", verified: true, email: "a@example.com" };
const MINE = { ...openingAnswers(), name: "Sam", areas: ["work"] };
const DAY = 24 * 60 * 60 * 1000;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchSavedAnswers).mockResolvedValue(null);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/start?step=plans&from=confirm");
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  window.history.replaceState(null, "", "/");
});

const mount = (startStep = "plans", session: typeof SESSION | null = SESSION) =>
  act(async () => {
    root.render(h(Ob3Flow, { session, startStep }));
  });

/** What another tab of this browser left behind. */
const keep = (over: { email?: string; expires?: number } = {}) =>
  window.localStorage.setItem(
    "ob3-draft-owned",
    JSON.stringify({
      a: MINE,
      email: "A@Example.com",
      expires: Date.now() + DAY,
      ...over,
    })
  );

const kept = () =>
  JSON.parse(window.localStorage.getItem("ob3-draft-owned") ?? "null");

const asksTheName = () => {
  expect(saveAnswersRemote).not.toHaveBeenCalled();
  expect(host.textContent).toMatch(/What should we call you/);
};

it("a new tab goes on at the gift with this account's answers", async () => {
  keep();
  await mount();
  expect(fetchSavedAnswers).not.toHaveBeenCalled();
  expect(saveAnswersRemote).toHaveBeenCalledWith(MINE);
});

it.each([
  ["no draft", () => undefined],
  ["another account's draft", () => keep({ email: "b@example.com" })],
  ["a draft older than a day", () => keep({ expires: Date.now() - 1 })],
  [
    "an unreadable draft",
    () => window.localStorage.setItem("ob3-draft-owned", "{not json"),
  ],
])("with %s it asks the name and writes nothing", async (_n, arrange) => {
  arrange();
  await mount();
  asksTheName();
});

it("an unreadable draft leaves the server's answers as they are", async () => {
  window.localStorage.setItem("ob3-draft-owned", "{not json");
  jest.mocked(fetchSavedAnswers).mockResolvedValue(MINE);
  await mount();
  expect(saveAnswersRemote).toHaveBeenCalledTimes(1);
  expect(saveAnswersRemote).toHaveBeenCalledWith(MINE);
});

it("never saves the opening defaults, on any way in", async () => {
  window.history.replaceState(null, "", "/start?step=plans");
  await mount();
  expect(saveAnswersRemote).not.toHaveBeenCalled();
});

it("this tab's own answers win over the kept ones", async () => {
  keep();
  const tab = { ...MINE, name: "Alex" };
  window.sessionStorage.setItem("ob3-draft", JSON.stringify({ a: tab }));
  await mount();
  expect(saveAnswersRemote).toHaveBeenCalledWith(tab);
});

/** Creates an account by email on the account step, as a visitor. */
async function signUp(a: typeof MINE) {
  window.history.replaceState(null, "", "/start?step=account");
  window.sessionStorage.setItem("ob3-draft", JSON.stringify({ a }));
  await mount("account", null);
  expect(kept()).toBeNull();

  const button = (label: string) =>
    Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(label)
    )!;
  const type = (label: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(
      `input[aria-label=${label}]`
    )!;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(async () => button("Continue with email").click());
  await act(async () => {
    host.querySelector<HTMLInputElement>("input[type=checkbox]")!.click();
    type("Email", "a@example.com");
    type("Password", "long enough");
  });
  await act(async () => button("Create account").click());
}

it("signing up by email keeps the answers in the browser only", async () => {
  await signUp(MINE);

  expect(signIn).toHaveBeenCalled();
  expect(registerEmail).toHaveBeenCalledWith(
    "a@example.com",
    "long enough",
    "Sam",
    true
  );
  expect(kept()).toMatchObject({ email: "a@example.com", a: MINE });
  expect(kept().expires).toBeGreaterThan(Date.now() + DAY - 60_000);
  expect(kept().expires).toBeLessThanOrEqual(Date.now() + DAY);
});

it("signing up with every default still keeps them for the mail link", async () => {
  await signUp(openingAnswers());
  expect(kept()).toMatchObject({
    email: "a@example.com",
    a: openingAnswers(),
  });

  /* The link opens a new tab: it has no draft of its own. */
  act(() => root.unmount());
  root = createRoot(host);
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/start?step=plans&from=confirm");
  await mount();
  expect(host.textContent).not.toMatch(/What should we call you/);
  expect(saveAnswersRemote).not.toHaveBeenCalled();
});

it("kept defaults give way to answers saved on the server", async () => {
  keep();
  window.localStorage.setItem(
    "ob3-draft-owned",
    JSON.stringify({ ...kept(), a: openingAnswers() })
  );
  jest.mocked(fetchSavedAnswers).mockResolvedValue(MINE);
  await mount();
  expect(saveAnswersRemote).toHaveBeenCalledWith(MINE);
});

it("writing the week removes the kept answers", async () => {
  keep();
  jest.mocked(commitWeek).mockResolvedValue({ tasks: 1 } as never);
  window.history.replaceState(null, "", "/start?step=opening");
  await mount("opening");
  expect(commitWeek).toHaveBeenCalledWith(MINE);
  expect(kept()).toBeNull();
});

it("sign-out removes the kept answers", () => {
  keep();
  clearUserScopedStorage(window.localStorage);
  expect(kept()).toBeNull();
});

const press = (label: string) =>
  act(async () => {
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent === label)!
      .click();
  });

it.each(["plans", "opening"])(
  "on %s a failed read of the saved answers asks to try again, not defaults",
  async (step) => {
    window.localStorage.setItem(
      "ob3-draft-owned",
      JSON.stringify({
        a: openingAnswers(),
        email: SESSION.email,
        expires: Date.now() + DAY,
      })
    );
    jest.mocked(fetchSavedAnswers).mockRejectedValueOnce(new Error("offline"));
    jest.mocked(fetchSavedAnswers).mockResolvedValue(MINE);
    jest.mocked(commitWeek).mockResolvedValue({ tasks: 1 } as never);
    window.history.replaceState(null, "", `/start?step=${step}&from=confirm`);
    await mount(step);

    expect(host.textContent).toMatch(/Could not read your saved answers/);
    expect(host.textContent).not.toMatch(/Continue/);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    });
    expect(saveAnswersRemote).not.toHaveBeenCalled();
    expect(commitWeek).not.toHaveBeenCalled();

    await press("Try again");
    expect(host.textContent).not.toMatch(/Could not read your saved answers/);
    const written = step === "plans" ? saveAnswersRemote : commitWeek;
    expect(written).toHaveBeenCalledWith(MINE);
  }
);

const refused = (status: number) =>
  Object.assign(new Error("refused"), { status });

it("signed out in another tab: a failed read goes to sign in and back", async () => {
  keep();
  window.localStorage.setItem(
    "ob3-draft-owned",
    JSON.stringify({ ...kept(), a: openingAnswers() })
  );
  jest.mocked(fetchSavedAnswers).mockRejectedValue(refused(401));
  const real = Object.getOwnPropertyDescriptor(window, "location")!;
  const assign = jest.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { pathname: "/start", search: "?step=plans&from=confirm", assign },
  });
  try {
    await mount();
  } finally {
    Object.defineProperty(window, "location", real);
  }
  expect(assign).toHaveBeenCalledWith(
    "/auth/signin?callbackUrl=%2Fstart%3Fstep%3Dplans%26from%3Dconfirm"
  );
  expect(kept()).toMatchObject({ a: openingAnswers() });
  expect(saveAnswersRemote).not.toHaveBeenCalled();
});

it("address not confirmed: a failed read goes to the confirm step, then reads again", async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(fetchSavedAnswers).mockRejectedValueOnce(refused(403));
    jest.mocked(fetchSavedAnswers).mockResolvedValue(MINE);
    await mount();
    expect(host.textContent).toMatch(/Waiting for your link/);
    expect(host.textContent).not.toMatch(/Could not read/);
    expect(saveAnswersRemote).not.toHaveBeenCalled();

    jest.mocked(emailVerified).mockResolvedValue(true);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
    expect(fetchSavedAnswers).toHaveBeenCalledTimes(2);
    expect(saveAnswersRemote).toHaveBeenCalledWith(MINE);
  } finally {
    jest.useRealTimers();
  }
});

it("the last step goes to the link that brought the person here", async () => {
  jest.useFakeTimers();
  try {
    keep();
    jest.mocked(commitWeek).mockResolvedValue({
      opensOn: "2027-01-05",
      opensWeek: "2027-01-04",
    } as never);
    window.history.replaceState(null, "", "/start?step=opening");
    await mount("opening");
    await act(async () => {
      await jest.advanceTimersByTimeAsync(4000);
    });
    expect(afterOnboardingPath).toHaveBeenCalledWith(
      "/calendar?date=2027-01-05&week=2027-01-04",
      { paid: false }
    );
    expect(window.location.hash).toBe("#asked-for");
  } finally {
    jest.useRealTimers();
  }
});

/* "Connect your AI" (the server says it is due): the calendar path goes to
   Connections untouched; everybody else passes through /start/ai. */
it.each([
  ["is due", { offerAi: true }, "/start/ai?next=%2Fcalendar"],
  ["is off or spent", { offerAi: false }, "/calendar"],
])("when the offer %s the last step asks for %s", async (_n, extra, path) => {
  jest.useFakeTimers();
  try {
    keep();
    jest.mocked(commitWeek).mockResolvedValue({ ...extra } as never);
    window.history.replaceState(null, "", "/start?step=opening");
    await mount("opening");
    await act(async () => {
      await jest.advanceTimersByTimeAsync(4000);
    });
    // A remembered link still replaces whatever is asked for here.
    expect(afterOnboardingPath).toHaveBeenCalledWith(path, { paid: false });
    expect(window.location.hash).toBe("#asked-for");
  } finally {
    jest.useRealTimers();
  }
});
