/**
 * @jest-environment jsdom
 *
 * The first screen: somebody already signed in is not told that no account is
 * needed yet, or offered to sign in.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { Ob3Flow, type Ob3Session } from "../Ob3Flow";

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

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  window.sessionStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const mount = (session: Ob3Session | null) =>
  act(async () => {
    root.render(h(Ob3Flow, { session, startStep: "welcome" }));
  });

const ACCOUNTLESS = [
  "No account until the end",
  "I already have an account",
  "before you make an account",
];

it("tells a visitor that no account is needed yet", async () => {
  await mount(null);
  for (const line of ACCOUNTLESS) expect(host.textContent).toContain(line);
});

it("leaves those lines out for somebody signed in", async () => {
  await mount({ userId: "u1", verified: true, email: "a@example.com" });
  for (const line of ACCOUNTLESS) expect(host.textContent).not.toContain(line);
  expect(host.textContent).toContain("around your calendar.");
  expect(host.textContent).toContain("About two minutes");
  expect(host.textContent).toContain("Get started");
});
