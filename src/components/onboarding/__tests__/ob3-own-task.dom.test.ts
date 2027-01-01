/**
 * @jest-environment jsdom
 *
 * The tasks step: text typed into the box but not added is kept as a task
 * when the person continues, the same as after Add.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { startingAnswers } from "@/lib/onboarding/answers";

import { Ob3Flow } from "../Ob3Flow";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/styles/onboarding/ob3-desk.css", () => ({}));
jest.mock("@/styles/onboarding/ob3.css", () => ({}));
jest.mock("@/styles/onboarding-entry.css", () => ({}));
jest.mock("@/lib/needt3/fonts", () => ({ V3_FONT_CLASSES: "" }));
jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("../WarmApp", () => ({ WarmApp: () => null }));
jest.mock("../Ob3Sky", () => ({ Ob3Sky: () => null }));
jest.mock("@/components/needt3/phone/auth/BarStyleStep", () => ({
  BarStyleStep: () => null,
}));
jest.mock("../ob3-api", () => ({
  browserZone: () => "UTC",
  fetchPlan: jest.fn(() => new Promise(() => undefined)),
  saveAnswersRemote: jest.fn(async () => undefined),
  signInProviders: jest.fn(async () => []),
  publicSignupOpen: jest.fn(async () => true),
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(h(Ob3Flow, { session: null, startStep: "tasks" }));
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const box = () => host.querySelector<HTMLInputElement>(".ob3-add input");

async function type(text: string) {
  const input = box()!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const click = (selector: string) =>
  act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());

/** Typed tasks in the saved draft, without the generated id. */
const own = () => {
  const raw = window.sessionStorage.getItem("ob3-draft");
  const saved: (typeof LANDLORD)[] = raw ? JSON.parse(raw).a.own : [];
  return saved.map(({ area, title, minutes, rep }) => ({
    area,
    title,
    minutes,
    rep,
  }));
};

const LANDLORD = {
  area: "work",
  title: "Call the landlord",
  minutes: 15,
  rep: 1,
};

it("Continue keeps the text left in the box, read as Add reads it", async () => {
  await type("Call the landlord 15 min");
  await click(".ob3-cta");
  expect(box()).toBeNull(); // the next step
  expect(own()).toEqual([LANDLORD]);
});

it("does not add it twice after Add", async () => {
  await type("Call the landlord 15 min");
  await click(".ob3-add button");
  expect(own()).toEqual([LANDLORD]);
  await click(".ob3-cta");
  expect(box()).toBeNull();
  expect(own()).toEqual([LANDLORD]);
});

it("Enter outside the box keeps it too", async () => {
  await type("Call the landlord 15 min");
  await act(async () => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
    );
  });
  expect(box()).toBeNull();
  expect(own()).toEqual([LANDLORD]);
});

it("Skip keeps it too", async () => {
  await type("Call the landlord 15 min");
  const skip = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "Skip"
  )!;
  await act(async () => skip.click());
  expect(box()).toBeNull();
  expect(own()).toEqual([LANDLORD]);
});

const cta = () => host.querySelector<HTMLButtonElement>(".ob3-cta")!;
const NEED = "Type one task or tap a ready one to go on.";

it("starts with no ready-made task ticked and says what is needed", () => {
  expect(host.querySelectorAll(".ob3-task").length).toBeGreaterThan(0);
  expect(host.querySelectorAll(".ob3-task.is-on")).toHaveLength(0);
  expect(cta().disabled).toBe(true);
  expect(host.textContent).toContain(NEED);
});

it("spaces do not count as a task", async () => {
  await type("   ");
  expect(cta().disabled).toBe(true);
  expect(host.textContent).toContain(NEED);
});

it("one tap on a ready-made task lets the person on", async () => {
  await click(".ob3-task");
  expect(cta().disabled).toBe(false);
  expect(host.textContent).not.toContain(NEED);
  await click(".ob3-cta");
  expect(box()).toBeNull();
  expect(own()).toEqual([]);
});

it("the box comes before the ready-made tasks", () => {
  const list = host.querySelector(".ob3-tasks")!;
  expect(
    box()!.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
});

it("Skip with nothing chosen plans with ready-made tasks", async () => {
  const skip = Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === "Skip"
  )!;
  await act(async () => skip.click());
  const saved = JSON.parse(window.sessionStorage.getItem("ob3-draft")!).a;
  expect(saved.picks).toEqual(startingAnswers().picks);
});

it("counts what the person chose, not the ritual", async () => {
  await type("Call the landlord 15 min");
  await click(".ob3-add button");
  expect(host.querySelector(".ob3-foot")!.textContent).toContain(
    "1 task · 15 min a week"
  );
});
