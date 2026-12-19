/**
 * @jest-environment jsdom
 *
 * The Telegram row on the phone Connections screen: Connect shows the code
 * under the row with the time left, linked shows Connected and Disconnect.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { V3PortalScope } from "../../../ctx/PortalScope";
import { TelegramPhoneRow } from "../TelegramPhoneRow";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const notify = {
  success: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
};
jest.mock("@/lib/notifications", () => ({
  notify: {
    success: (...a: unknown[]) => notify.success(...a),
    error: (...a: unknown[]) => notify.error(...a),
    info: (...a: unknown[]) => notify.info(...a),
  },
}));
const sendJson = jest.fn();
jest.mock("@/lib/needt3/hooks/core", () => ({
  ApiError: class ApiError extends Error {
    constructor(
      public readonly status: number,
      message: string
    ) {
      super(message);
    }
  },
  sendJson: (...a: unknown[]) => sendJson(...a),
}));

const NOW = Date.parse("2026-12-19T10:00:19.000Z");
const CODE = {
  channel: "telegram",
  code: "483920",
  expiresAt: "2026-12-19T10:10:00.000Z",
  deepLink: "https://t.me/needt_bot?start=483920",
};

let host: HTMLDivElement;
let root: Root;
const onChanged = jest.fn(async () => undefined);
const $ = (sel: string) => host.querySelector(sel) as HTMLElement;
const text = (sel: string) => $(sel)?.textContent ?? null;
const click = (el: Element | null) =>
  act(() => {
    el?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
const flush = () => act(async () => void (await Promise.resolve()));
const draw = (p: { configured: boolean; linked: boolean }) =>
  act(() =>
    root.render(
      h(V3PortalScope, null, h(TelegramPhoneRow, { onChanged, ...p }))
    )
  );

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  sendJson.mockReset();
  onChanged.mockClear();
  Object.values(notify).forEach((f) => f.mockClear());
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
});

it("shows the code under the row after Connect", async () => {
  sendJson.mockResolvedValue(CODE);
  draw({ configured: true, linked: false });
  click($('[data-ppl-connect="telegram"]'));
  await flush();
  expect(text("[data-ppl-tg-code]")).toBe("483 920");
  expect(host.textContent).toContain("Code expires in 9:41");
  expect(host.textContent).toContain("@needt_bot");
  expect($("[data-ppl-tg-open]")).not.toBeNull();
});

it("says Connected and offers Disconnect once linked", () => {
  draw({ configured: true, linked: true });
  expect(host.textContent).toContain("Connected");
  expect($("[data-ppl-tg-disconnect]")).not.toBeNull();
});

it("is quiet when the server has no bot", () => {
  draw({ configured: false, linked: false });
  expect(host.textContent).toContain("Not available yet");
  expect($('[data-ppl-connect="telegram"]')).toBeNull();
});
