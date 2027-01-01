/**
 * @jest-environment jsdom
 *
 * The browser's Back and Forward, a reload and a closed tab must not cost a
 * visitor the week they were planning.
 */
import { act } from "react";

import { openingAnswers } from "@/lib/onboarding/answers";

import { commitWeek, registerEmail } from "../ob3-api";
import {
  SESSION,
  browserBack,
  browserForward,
  button,
  createByEmail,
  forward,
  freezeDate,
  host,
  lineBox,
  mount,
  place,
  step,
  tabDraft,
  tap,
  type,
  unmount,
} from "./ob3-harness";

jest.mock("@/styles/onboarding/ob3-desk.css", () => ({}));
jest.mock("@/styles/onboarding/ob3.css", () => ({}));
jest.mock("@/styles/onboarding-entry.css", () => ({}));
jest.mock("@/lib/needt3/fonts", () => ({ V3_FONT_CLASSES: "" }));
jest.mock("next-auth/react", () => ({ signIn: jest.fn(async () => ({})) }));
jest.mock("../WarmApp", () => ({ WarmApp: () => null }));
jest.mock("../Ob3Sky", () => ({ Ob3Sky: () => null }));
jest.mock("../ob3-api", () => jest.requireActual("./ob3-api-mock").apiMock());

beforeEach(() => {
  jest.clearAllMocks();
  freezeDate();
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.history.pushState(null, "", "/start");
});
afterEach(() => {
  unmount();
  jest.useRealTimers();
});

const LINE = "Call the landlord";
const HOUR = 60 * 60 * 1000;
const anHourLater = () => jest.setSystemTime(Date.now() + HOUR);
const closeTab = () => {
  unmount();
  window.sessionStorage.clear();
};
const visitorCopy = () => window.localStorage.getItem("ob3-draft-visitor");

/** tasks → week → cats → days → account */
const toAccount = async () => {
  await place(LINE);
  await forward();
  await forward();
  await forward();
  expect(step()).toBe("account");
};

it("Back and Forward walk the screens, and the address names the screen", async () => {
  await mount();
  await place(LINE);
  await forward();
  expect(step()).toBe("cats");
  expect(window.location.search).toBe("?step=cats");
  await browserBack();
  expect(step()).toBe("week");
  await browserBack();
  expect(step()).toBe("tasks");
  expect(lineBox().value).toBe(LINE);
  await browserForward();
  expect(step()).toBe("week");
});

it("a reload stays on the screen, with what was answered", async () => {
  await mount();
  await place(LINE);
  await forward();
  await act(async () =>
    host.querySelector<HTMLButtonElement>(".ob3-cat")!.click()
  );
  unmount();
  await mount("cats");
  expect(step()).toBe("cats");
  expect(tabDraft().a.areas).toHaveLength(1);
  expect(tabDraft().a.own[0].title).toBe(LINE);
});

it("typed, the tab closed, opened an hour later: the line is still in the field", async () => {
  await mount();
  await type(lineBox(), LINE);
  closeTab();
  anHourLater();
  await mount();
  expect(step()).toBe("tasks");
  expect(lineBox().value).toBe(LINE);
  await forward();
  expect(step()).toBe("week");
  expect(tabDraft().a.own).toMatchObject([{ title: LINE }]);
});

it("a closed tab: the answers and the place are still there", async () => {
  await mount();
  await place(LINE);
  await forward();
  closeTab();
  anHourLater();
  await mount();
  expect(step()).toBe("cats");
  await tap("Back");
  expect(host.textContent).toContain(LINE);
  await tap("Back");
  expect(lineBox().value).toBe(LINE);
});

it("an address that names a screen wins over the place they left", async () => {
  await mount();
  await place(LINE);
  closeTab();
  await mount("days");
  expect(step()).toBe("days");
});

it("answers older than a day are forgotten", async () => {
  window.localStorage.setItem(
    "ob3-draft-visitor",
    JSON.stringify({
      a: openingAnswers(),
      line: LINE,
      step: "cats",
      expires: Date.now() - 1,
    })
  );
  await mount();
  expect(step()).toBe("tasks");
  expect(lineBox().value).toBe("");
  expect(visitorCopy()).toBeNull();
});

it("making an account removes the visitor's copy, and Back skips the form", async () => {
  await mount();
  await toAccount();
  expect(visitorCopy()).not.toBeNull();
  await createByEmail();
  expect(registerEmail).toHaveBeenCalled();
  expect(step()).toBe("verify");
  expect(visitorCopy()).toBeNull();
  await browserBack();
  expect(step()).toBe("days");
  await forward();
  expect(step()).toBe("verify");
});

it("Back does not leave while the week is being written", async () => {
  await mount(undefined, SESSION);
  await place(LINE);
  await forward();
  await forward();
  await forward();
  expect(step()).toBe("opening");
  expect(window.location.search).toBe("?step=days");
  await browserBack();
  expect(step()).toBe("opening");
  expect(window.location.search).toBe("?step=days");
});

describe("once the week is written", () => {
  const write = async () => {
    jest
      .mocked(commitWeek)
      .mockResolvedValue({ tasks: 1, nextWeek: false } as never);
    await mount(undefined, SESSION);
    await place(LINE);
    await forward();
    await forward();
    await forward();
    expect(step()).toBe("opening");
  };
  const copies = () => [
    window.sessionStorage.getItem("ob3-draft"),
    window.localStorage.getItem("ob3-draft-owned"),
    visitorCopy(),
  ];

  it("Back from the next page brings no draft to life and writes nothing", async () => {
    await write();
    expect(copies()).toEqual([null, null, null]);
    const writes = jest.mocked(commitWeek).mock.calls.length;
    unmount();
    // The entry left behind is the last choice, loaded again.
    await mount("days", SESSION);
    expect(step()).toBe("days");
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
    expect(step()).toBe("days");
  });

  it("the bare address starts anew and keeps answers again", async () => {
    await write();
    unmount();
    await mount(undefined, SESSION);
    await type(lineBox(), "Water the plants");
    expect(copies()[0]).toContain("Water the plants");
  });
});

it.each(["google", "apple"])(
  "back from %s with an account: the visitor's copy is gone, the answers stay",
  async (provider) => {
    await mount();
    await toAccount();
    expect(visitorCopy()).not.toBeNull();
    unmount();
    // The provider returns to this tab, with a session.
    window.history.pushState(null, "", `/start?step=verify&acct=${provider}`);
    await mount("verify", SESSION);
    expect(visitorCopy()).toBeNull();
    const own = JSON.parse(window.localStorage.getItem("ob3-draft-owned")!);
    expect(own).toMatchObject({
      email: "a@example.com",
      a: { own: [{ title: LINE }] },
    });
    expect(host.textContent).toContain(
      `Signed in with ${provider === "apple" ? "Apple" : "Google"}`
    );
  }
);

it("an account made with an emailed code: the setup opens without the visitor's copy", async () => {
  await mount();
  await place(LINE);
  closeTab();
  await mount(undefined, SESSION);
  expect(step()).toBe("tasks");
  expect(lineBox().value).toBe("");
  expect(visitorCopy()).toBeNull();
});

it("only a visitor on the first screen is offered to sign in", async () => {
  const link = () => host.querySelector('a[href="/auth/signin"]');
  await mount();
  expect(link()).not.toBeNull();
  await place(LINE);
  expect(link()).toBeNull();
  closeTab();
  window.localStorage.clear();
  await mount(undefined, SESSION);
  expect(link()).toBeNull();
  expect(button("Nothing comes to mind")).toBeDefined();
});
