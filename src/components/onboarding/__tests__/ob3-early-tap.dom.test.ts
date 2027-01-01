/**
 * @jest-environment jsdom
 *
 * What is typed into the first field before the page's script runs is kept.
 */
import { EARLY_LINE_SCRIPT, takeEarlyLine } from "../ob3-early-tap";
import { lineBox, mount, tabDraft, unmount } from "./ob3-harness";

jest.mock("@/styles/onboarding/ob3-desk.css", () => ({}));
jest.mock("@/styles/onboarding/ob3.css", () => ({}));
jest.mock("@/styles/onboarding-entry.css", () => ({}));
jest.mock("@/lib/needt3/fonts", () => ({ V3_FONT_CLASSES: "" }));
jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("../WarmApp", () => ({ WarmApp: () => null }));
jest.mock("../Ob3Sky", () => ({ Ob3Sky: () => null }));
jest.mock("../ob3-api", () => jest.requireActual("./ob3-api-mock").apiMock());

const script = () => {
  (window as { __ob3Line?: string | null }).__ob3Line = undefined;
  new Function(EARLY_LINE_SCRIPT)();
};

/** The field as the server sends it, before any React. */
const serverHtml = () => {
  document.body.innerHTML =
    '<div class="ob3-add ob3-line"><input /></div><input id="other" />';
};

const write = (selector: string, value: string) => {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  serverHtml();
});
afterEach(() => {
  unmount();
  document.body.innerHTML = "";
});

it("keeps a line typed before the flow could answer, and gives it once", () => {
  script();
  write(".ob3-line input", "Call the");
  write(".ob3-line input", "Call the landlord");
  expect(takeEarlyLine()).toBe("Call the landlord");
  expect(takeEarlyLine()).toBe("");
});

it("another field, or typing after the flow took over, is not one", () => {
  script();
  write("#other", "nope");
  expect(takeEarlyLine()).toBe("");
  write(".ob3-line input", "late");
  expect(takeEarlyLine()).toBe("");
});

it("keeps no more than the field holds", () => {
  script();
  write(".ob3-line input", "x".repeat(300));
  expect(takeEarlyLine()).toHaveLength(200);
});

it("the line stands in the field once the flow runs, and is kept", async () => {
  script();
  write(".ob3-line input", "Call the landlord");
  document.body.innerHTML = "";
  await mount();
  expect(lineBox().value).toBe("Call the landlord");
  expect(tabDraft().line).toBe("Call the landlord");
});

it("what was just typed wins over the copy of an earlier visit", async () => {
  window.localStorage.setItem(
    "ob3-draft-visitor",
    JSON.stringify({
      a: {},
      line: "Old line",
      step: "tasks",
      expires: Date.now() + 60_000,
    })
  );
  script();
  write(".ob3-line input", "New line");
  document.body.innerHTML = "";
  await mount();
  expect(lineBox().value).toBe("New line");
});
