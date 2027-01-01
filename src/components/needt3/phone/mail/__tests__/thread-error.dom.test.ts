/**
 * @jest-environment jsdom
 *
 * The phone reader when the message does not arrive: the error and a way to
 * reconnect, not the preview passing for the whole message.
 */
import { act, createElement as h } from "react";

import { createRoot } from "react-dom/client";

import type { V3MailThread } from "@/lib/needt3/map";

import type { Mailbox } from "../../../mail/useMailbox";
import { PhoneThread } from "../PhoneThread";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/components/needt3/root/V3Root", () => ({
  useDesignV3: () => true,
}));
jest.mock("@/lib/needt3/hooks/mail", () => ({
  useThread: () => ({
    isError: true,
    isSuccess: false,
    data: undefined,
    refetch: jest.fn(),
  }),
}));
jest.mock("@/lib/needt3/hooks/mail-accounts", () => ({
  useMailRef: () => ({ data: undefined }),
  useMailAccounts: () => ({ data: [{ id: "a1", provider: "OUTLOOK" }] }),
}));
// The sheet's gestures have their own tests; here only what it holds.
jest.mock("../../kit", () => {
  const react = jest.requireActual("react");
  return {
    PkSheet: (p: { children?: unknown }) =>
      react.createElement("div", null, p.children),
    PkButton: () => null,
  };
});

const message = {
  id: "m1",
  accountId: "a1",
  subject: "Quote",
  from: "Dana",
  fromEmail: "dana@example.com",
  receivedAt: "2026-10-12T09:12",
  preview: "Hi, about the",
  attachments: [],
} as unknown as V3MailThread;

it("shows the error with Reconnect instead of the preview", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const box = { made: new Map(), madeServer: new Map(), tz: "UTC" };
  act(() =>
    root.render(
      h(PhoneThread, {
        box: box as unknown as Mailbox,
        m: message,
        open: true,
        onClose: jest.fn(),
        onActs: jest.fn(),
      })
    )
  );
  expect(host.textContent).toContain("Couldn’t load this message.");
  expect(host.textContent).not.toContain("Hi, about the");
  expect(host.querySelector("[data-pml-reconnect]")?.getAttribute("href")).toBe(
    "/api/mail/oauth/outlook/auth"
  );
  act(() => root.unmount());
  host.remove();
});
