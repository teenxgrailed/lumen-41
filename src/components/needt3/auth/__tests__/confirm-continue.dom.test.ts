/**
 * @jest-environment jsdom
 *
 * The confirm page hands the screen the server named to "Continue to Needt".
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { V3ConfirmEmailRoute } from "../ConfirmEmailRoute";
import { confirmedNext } from "../link-logic";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../link-logic", () => ({
  ...jest.requireActual("../link-logic"),
  confirmedNext: jest.fn(() => "#went"),
}));
jest.mock("../AuthScope", () => ({
  AuthScope: ({ children }: { children: unknown }) => children,
}));
jest.mock("@/styles/auth-entry.css", () => ({}), { virtual: true });
jest.mock("@/lib/needt3/fonts", () => ({ V3_FONT_CLASSES: "" }));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  (globalThis as { fetch?: unknown }).fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      status: "verified",
      next: "/start?step=opening&from=confirm",
    }),
  }));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const press = (selector: string) =>
  act(async () => {
    host.querySelector<HTMLElement>(selector)!.click();
  });

it("passes the named screen on", async () => {
  await act(async () => {
    root.render(
      h(V3ConfirmEmailRoute, { email: "a@example.com", token: "tok" })
    );
  });
  await press("[data-auth-confirm]");
  await press("[data-auth-continue]");
  expect(confirmedNext).toHaveBeenCalledWith(
    null,
    "/start?step=opening&from=confirm"
  );
});
