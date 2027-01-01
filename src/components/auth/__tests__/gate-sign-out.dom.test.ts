/**
 * @jest-environment jsdom
 *
 * The blocking confirm-your-email screen has no toasts, so a refused sign-out
 * is said on the screen itself.
 */
import { act, createElement as h } from "react";

import { createRoot } from "react-dom/client";

import {
  EmailVerificationGate,
  SIGN_OUT_REFUSED_NOTE,
} from "@/components/auth/EmailVerificationGate";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/components/needt3/auth/CheckInboxScreen", () => {
  const { createElement } = jest.requireActual("react");
  return {
    CheckInboxScreen: (props: { note?: string; onUseAnother: () => void }) =>
      createElement("button", { onClick: props.onUseAnother }, props.note),
  };
});
jest.mock("@/components/needt3/auth/AddEmailScreen", () => {
  const { createElement } = jest.requireActual("react");
  return {
    AddEmailScreen: (props: { signOutNote?: string; onSignOut: () => void }) =>
      createElement("button", { onClick: props.onSignOut }, props.signOutNote),
  };
});
jest.mock("@/lib/auth/client-sign-out", () => ({
  signOutOfNeedt: jest.fn(async () => false),
}));
jest.mock("@/lib/notifications", () => ({
  notify: { success: jest.fn(), error: jest.fn() },
}));

it.each([
  ["check your inbox", "sam@example.com"],
  ["add your email", null],
])("says so on the %s screen", async (_, email) => {
  global.fetch = jest.fn(() => new Promise(() => {})) as never;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      h(EmailVerificationGate, {
        initialStatus: { email, verified: false, required: true },
      })
    )
  );
  await act(async () => host.querySelector("button")!.click());
  expect(host.textContent).toBe(SIGN_OUT_REFUSED_NOTE);
  act(() => root.unmount());
});
