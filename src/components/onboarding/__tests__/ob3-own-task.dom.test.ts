/**
 * @jest-environment jsdom
 *
 * The first two screens: one line of the person's own (or three examples), and
 * where it landed. What they choose there is what the commit gets.
 */
import { act } from "react";

import { EXAMPLE_PICKS, planBlocker } from "@/lib/onboarding/answers";

import { commitWeek } from "../ob3-api";
import {
  SESSION,
  button,
  cta,
  forward,
  freezeDate,
  host,
  lineBox,
  mount,
  place,
  press,
  step,
  tabDraft,
  tap,
  timeBox,
  type,
  unmount,
} from "./ob3-harness";

jest.mock("@/styles/onboarding/ob3-desk.css", () => ({}));
jest.mock("@/styles/onboarding/ob3.css", () => ({}));
jest.mock("@/styles/onboarding-entry.css", () => ({}));
jest.mock("@/lib/needt3/fonts", () => ({ V3_FONT_CLASSES: "" }));
jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("../WarmApp", () => ({ WarmApp: () => null }));
jest.mock("../Ob3Sky", () => ({ Ob3Sky: () => null }));
jest.mock("../ob3-api", () => jest.requireActual("./ob3-api-mock").apiMock());

beforeEach(() => {
  jest.clearAllMocks();
  freezeDate();
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/start");
});
afterEach(() => {
  unmount();
  jest.useRealTimers();
});

const answers = () => tabDraft().a;
const heading = () => host.querySelector(".ob3-h")!.textContent;

/** Signed in, from the week screen to the commit. */
const toCommit = async () => {
  await forward(); // week -> cats
  await forward(); // cats -> days
  await forward(); // days -> opening
  expect(step()).toBe("opening");
  expect(commitWeek).toHaveBeenCalledTimes(1);
  return jest.mocked(commitWeek).mock.calls[0][0];
};

describe("the line", () => {
  it("nothing or spaces typed: nothing to place", async () => {
    await mount();
    expect(cta().textContent).toBe("Find a place for it");
    expect(cta().disabled).toBe(true);
    await type(lineBox(), "   ");
    expect(cta().disabled).toBe(true);
    await press("Enter", lineBox());
    expect(step()).toBe("tasks");
  });

  it("is read as the composer reads it", async () => {
    await mount();
    await place("Call the landlord 15 min");
    expect(step()).toBe("week");
    expect(answers().own).toMatchObject([
      { area: "home", title: "Call the landlord", minutes: 15, rep: 1 },
    ]);
    expect(answers().picks).toEqual([]);
    expect(heading()).toContain("It fits today");
  });

  it.each([
    ["in the field", () => lineBox()],
    ["with nothing focused", () => document.body],
  ])("Enter %s places it", async (_n, target) => {
    await mount();
    await type(lineBox(), "Call the landlord");
    await press("Enter", target());
    expect(step()).toBe("week");
    expect(answers().own).toHaveLength(1);
  });

  it("Enter on a focused button leaves the key to the button", async () => {
    await mount();
    await type(lineBox(), "Call the landlord");
    await press("Enter", button("Nothing comes to mind")!);
    expect(step()).toBe("tasks");
    expect(tabDraft().a.own).toEqual([]);
  });

  it("gone back and edited, it replaces the task instead of adding one", async () => {
    await mount();
    await place("Call the landlord");
    await tap("Back");
    expect(lineBox().value).toBe("Call the landlord");
    await place("Pay the rent 10 min");
    expect(answers().own).toMatchObject([
      { title: "Pay the rent", minutes: 10 },
    ]);
    expect(host.textContent).toContain("Pay the rent");
    expect(host.textContent).not.toContain("Call the landlord");
  });
});

describe("the week", () => {
  it("changing the time sends it with the task, on the day shown", async () => {
    await mount(undefined, SESSION);
    await place("Call the landlord");
    expect(timeBox()!.value).not.toBe("17:30");
    await type(timeBox()!, "17:30");
    expect(timeBox()!.value).toBe("17:30");
    // Straight on, before the plan has answered: the change goes along.
    const sent = await toCommit();
    expect(sent.own[0]).toMatchObject({ time: "17:30", day: "2027-01-04" });
  });

  it("Just the day: no hour, no hours on the days, and timing goes along", async () => {
    await mount(undefined, SESSION);
    await place("Call the landlord");
    expect(timeBox()).not.toBeNull();
    await tap("Just the day");
    expect(timeBox()).toBeNull();
    await forward();
    await forward();
    expect(step()).toBe("days");
    expect(host.textContent).not.toContain("Workday hours");
    expect(host.querySelector('[role="switch"]')).toBeNull();
    expect(host.textContent).not.toContain("of work time");
    await forward();
    expect(jest.mocked(commitWeek).mock.calls[0][0].timing).toBe("day");
  });

  it("At a time keeps the hours on the days", async () => {
    await mount();
    await place("Call the landlord");
    await forward();
    await forward();
    expect(host.textContent).toContain("Workday hours");
    expect(host.textContent).toContain("of work time");
  });

  it("areas are numbered in the order tapped, and none is fine", async () => {
    await mount();
    await place("Call the landlord");
    await forward();
    expect(host.querySelector(".ob3-foot")!.textContent).toContain(
      "None is fine too"
    );
    expect(cta().disabled).toBe(false);
    const cats = () =>
      Array.from(host.querySelectorAll<HTMLButtonElement>(".ob3-cat"));
    await tap(cats()[2].textContent!);
    await tap(cats()[0].textContent!);
    const ticks = cats().map(
      (c) => c.querySelector(".ob3-cat-tick")!.textContent
    );
    expect([ticks[2], ticks[0]]).toEqual(["1", "2"]);
    expect(answers().areas).toHaveLength(2);
  });
});

describe("Nothing comes to mind", () => {
  const rows = () =>
    Array.from(host.querySelectorAll<HTMLButtonElement>("button.ob3-li"));
  const open = async (session = SESSION) => {
    await mount(undefined, session);
    await tap("Nothing comes to mind");
    expect(step()).toBe("week");
  };

  it("shows three ready-made tasks, said to be examples", async () => {
    await open();
    expect(rows()).toHaveLength(3);
    for (const row of rows()) {
      expect(row.querySelector(".ob3-eg")!.textContent).toBe("Example");
      expect(row.getAttribute("aria-pressed")).toBe("false");
    }
    expect(heading()).toContain("example");
    expect(timeBox()).toBeNull();
    expect(button("Keep the examples")).toBeDefined();
    expect(cta().textContent).toBe("Write my own");
  });

  it("a tap makes one theirs, a second gives it back", async () => {
    await open();
    await tap(rows()[0].textContent!);
    expect(rows()[0].querySelector(".ob3-eg")!.textContent).toBe("Yours");
    expect(rows()[0].getAttribute("aria-pressed")).toBe("true");
    expect(answers().examples).toHaveLength(2);
    expect(answers().picks).toEqual([...EXAMPLE_PICKS]);
    expect(button("Continue")).toBeDefined();
    await tap(rows()[0].textContent!);
    expect(answers().examples).toHaveLength(3);
    expect(button("Keep the examples")).toBeDefined();
  });

  it("kept, the commit has the picks and says which are examples", async () => {
    await open();
    await tap("Keep the examples");
    await forward();
    await forward();
    const sent = jest.mocked(commitWeek).mock.calls[0][0];
    expect(sent.picks).toEqual([...EXAMPLE_PICKS]);
    expect(sent.examples).toEqual([...EXAMPLE_PICKS]);
    expect(sent.areas).toEqual(["work", "home", "people"]);
    expect(sent.own).toEqual([]);
  });

  it("Write my own goes back to the field, and the line takes their place", async () => {
    await open();
    await forward();
    expect(step()).toBe("tasks");
    await place("Call the landlord");
    expect(answers()).toMatchObject({ picks: [], examples: [] });
    expect(answers().own).toHaveLength(1);
  });
});

describe("ways round the first two screens", () => {
  const examples = () => tap("Nothing comes to mind");

  it("examples given up with every area still end in Needt", async () => {
    await mount(undefined, SESSION);
    await examples();
    await tap("Keep the examples");
    for (const on of host.querySelectorAll<HTMLButtonElement>(
      '.ob3-cat[aria-pressed="true"]'
    ))
      await tap(on.textContent!);
    expect(answers().areas).toEqual([]);
    await forward();
    await forward();
    expect(step()).toBe("opening");
    expect(planBlocker(jest.mocked(commitWeek).mock.calls[0][0])).toBeNull();
  });

  it("writing their own after the examples keeps only what they took", async () => {
    await mount();
    await examples();
    await forward(); // Write my own
    await place("Call the landlord");
    expect(answers()).toMatchObject({ picks: [], examples: [], areas: [] });
    await tap("Back");
    await examples();
    await act(async () =>
      host.querySelector<HTMLButtonElement>("button.ob3-li")!.click()
    );
    const [taken] = answers().picks.filter(
      (id: string) => !answers().examples.includes(id)
    );
    await forward();
    await place("Call the landlord");
    expect(answers()).toMatchObject({ picks: [taken], examples: [] });
    expect(answers().areas).toHaveLength(1);
  });

  it("examples are shown with hours, whatever was chosen before", async () => {
    await mount();
    await place("Call the landlord");
    await tap("Just the day");
    await tap("Back");
    await examples();
    expect(answers().timing).toBe("time");
  });

  it("the same line again keeps the time that was changed", async () => {
    await mount();
    await place("Call the landlord");
    await type(timeBox()!, "16:45");
    await act(async () => new Promise((r) => setTimeout(r, 800)));
    expect(answers().own[0].time).toBe("16:45");
    await tap("Back");
    await forward();
    expect(answers().own[0].time).toBe("16:45");
  });

  it("an hour that has passed today is not put in the past", async () => {
    await mount();
    await place("Call the landlord");
    await type(timeBox()!, "06:00");
    await act(async () => new Promise((r) => setTimeout(r, 800)));
    expect(answers().own[0]).toMatchObject({ day: null, time: "06:00" });
    expect(heading()).toContain("It fits tomorrow");
  });

  it.each(["week", "cats", "days"])(
    "an address in the middle (%s) with nothing said starts at the line",
    async (at) => {
      await mount(at);
      expect(step()).toBe("tasks");
    }
  );

  it("an unconfirmed account waits for its mail, not for Google", async () => {
    await mount(undefined, { ...SESSION, verified: false });
    await place("Call the landlord");
    await forward();
    await forward();
    await forward();
    expect(step()).toBe("verify");
    expect(button("Send it again")).toBeDefined();
  });

  it("an emptied field stays empty in the next tab", async () => {
    await mount();
    await type(lineBox(), "Call the landlord");
    await type(lineBox(), "");
    unmount();
    window.sessionStorage.clear();
    await mount();
    expect(lineBox().value).toBe("");
  });
});
