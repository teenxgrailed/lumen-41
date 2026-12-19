/**
 * @jest-environment jsdom
 *
 * The Telegram card on Connections: Connect makes a code and shows it with the
 * time left, the card polls until the chat is linked, and an unconfigured
 * server shows a quiet "Not available yet".
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { V3PortalScope } from "../../ctx/PortalScope";
import { POLL_MS, TelegramCard } from "../TelegramCard";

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
      h(V3PortalScope, null, h(TelegramCard, { i: 0, onChanged, ...p }))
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

describe("not configured", () => {
  it("says so quietly and offers no action", () => {
    draw({ configured: false, linked: false });
    expect(text("[data-cn-tg-kind]")).toBe("Not available yet");
    expect($("[data-cn-connect]")).toBeNull();
    expect($("[data-cn-tg-disconnect]")).toBeNull();
  });
});

describe("not linked", () => {
  it("Connect shows the code, the deep link, the bot and the clock", async () => {
    sendJson.mockResolvedValue(CODE);
    draw({ configured: true, linked: false });
    click($("[data-cn-connect='telegram']"));
    await flush();
    expect(sendJson).toHaveBeenCalledWith("/api/channels/link-code", "POST", {
      channel: "telegram",
    });
    expect(text("[data-cn-tg-code]")).toBe("483 920");
    const open = $("[data-cn-tg-open]") as HTMLAnchorElement;
    expect(open.href).toBe(CODE.deepLink);
    expect(open.target).toBe("_blank");
    expect(open.rel).toContain("noopener");
    expect(text("[data-cn-tg-send]")).toBe(
      "Or send these 6 digits to @needt_bot"
    );
    expect(text("[data-cn-tg-left]")).toBe("Expires in 9:41");
    act(() => void jest.advanceTimersByTime(1000));
    expect(text("[data-cn-tg-left]")).toBe("Expires in 9:40");
  });

  it("with no deep link there is no Open button and the bot has no name", async () => {
    sendJson.mockResolvedValue({ ...CODE, deepLink: null });
    draw({ configured: true, linked: false });
    click($("[data-cn-connect='telegram']"));
    await flush();
    expect($("[data-cn-tg-open]")).toBeNull();
    expect(text("[data-cn-tg-send]")).toBe(
      "Or send these 6 digits to the Needt bot"
    );
  });

  it("asks every three seconds whether the chat is linked, and stops on expiry", async () => {
    sendJson.mockResolvedValue(CODE);
    draw({ configured: true, linked: false });
    click($("[data-cn-connect='telegram']"));
    await flush();
    act(() => void jest.advanceTimersByTime(POLL_MS));
    expect(onChanged).toHaveBeenCalledTimes(1);
    act(() => void jest.advanceTimersByTime(POLL_MS));
    expect(onChanged).toHaveBeenCalledTimes(2);
    act(() => void jest.advanceTimersByTime(10 * 60 * 1000));
    expect(text("[data-cn-tg-expired]")).toBe("Code expired");
    const polls = onChanged.mock.calls.length;
    act(() => void jest.advanceTimersByTime(30_000));
    expect(onChanged).toHaveBeenCalledTimes(polls);
    expect($("[data-cn-tg-new]")).not.toBeNull();
  });

  it("folds into Connected and says so when the chat links", async () => {
    sendJson.mockResolvedValue(CODE);
    draw({ configured: true, linked: false });
    click($("[data-cn-connect='telegram']"));
    await flush();
    draw({ configured: true, linked: true });
    expect($("[data-cn-tg-code]")).toBeNull();
    expect(text("[data-cn-pill='connected']")).toBe("Connected");
    expect(notify.success).toHaveBeenCalledWith("Telegram connected");
    expect($("[data-cn-tg-disconnect]")).not.toBeNull();
  });

  it("says plainly when a code could not be made", async () => {
    sendJson.mockRejectedValue(new Error("down"));
    draw({ configured: true, linked: false });
    click($("[data-cn-connect='telegram']"));
    await flush();
    expect(notify.error).toHaveBeenCalledWith(
      "Couldn't make a code. Try again."
    );
    expect($("[data-cn-tg-code]")).toBeNull();
  });
});

describe("linked", () => {
  it("Disconnect asks first, then deletes and refreshes", async () => {
    sendJson.mockResolvedValue({ channel: "telegram", unlinked: true });
    draw({ configured: true, linked: true });
    click($("[data-cn-tg-disconnect]"));
    await flush();
    expect(sendJson).not.toHaveBeenCalled();
    click(document.querySelector("[data-cn-tg-confirm]"));
    await flush();
    expect(sendJson).toHaveBeenCalledWith("/api/channels/telegram", "DELETE");
    expect(onChanged).toHaveBeenCalled();
  });
});
