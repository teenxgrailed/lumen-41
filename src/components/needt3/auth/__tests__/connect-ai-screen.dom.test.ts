/**
 * @jest-environment jsdom
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { ConnectAiScreen } from "../OnboardingMap";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/styles/auth-entry.css", () => ({}));
jest.mock("@/lib/needt3/fonts", () => ({ V3_FONT_CLASSES: "" }));
jest.mock("../AuthSky", () => ({
  AuthSky: ({ children }: { children: unknown }) => children,
}));

let host: HTMLDivElement;
let root: Root;
const go = jest.fn();

beforeEach(() => {
  go.mockClear();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }),
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(h(ConnectAiScreen, { next: "/calendar", go })));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const click = (selector: string) =>
  act(() => {
    host.querySelector<HTMLElement>(selector)!.click();
  });
const tile = (name: string) =>
  Array.from(host.querySelectorAll<HTMLElement>(".omap-tile")).find(
    (b) => b.querySelector("b")?.textContent === name
  )!;

it("is step 3 of the map, without Back or the four-step progress line", () => {
  expect(host.querySelector(".ac-title")?.textContent).toBe("Connect your AI");
  expect(host.querySelector("[data-omap-back]")).toBeNull();
  expect(host.querySelector("[role='progressbar']")).toBeNull();
});

it("Skip goes on to where the person was headed", () => {
  click("[data-omap-skip]");
  expect(go).toHaveBeenCalledWith("/calendar");
});

it.each([
  ["Claude", "claude"],
  ["ChatGPT", "chatgpt"],
  ["Codex", "othermcp"],
])("Next with %s opens its connect steps", (name, id) => {
  act(() => tile(name).click());
  expect(tile(name).getAttribute("aria-pressed")).toBe("true");
  expect(host.querySelectorAll("[aria-pressed='true']")).toHaveLength(1);
  click("[data-omap-next]");
  expect(go).toHaveBeenCalledWith(`/connections?ai=${id}#ai`);
});
