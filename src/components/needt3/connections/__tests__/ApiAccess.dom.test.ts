/**
 * @jest-environment jsdom
 *
 * The Needt API tile's sheet: where a person makes an access token, the MCP
 * address to copy, and the connector API docs.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { API_DOCS_URL, ApiAccess } from "../ApiAccess";
import type { McpConnect } from "../useMcpConnect";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/lib/notifications", () => ({
  notify: { success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

const makeToken = jest.fn().mockResolvedValue(true);
const mcp = {
  apps: [],
  failed: false,
  reload: jest.fn(),
  hasToken: false,
  tokens: [],
  token: null,
  tokenName: null,
  making: false,
  makeToken,
  revokeToken: jest.fn(),
  disconnectApp: jest.fn(),
  url: "https://use.needt.app/api/mcp",
  oauthUrl: "https://mcp.needt.app/mcp",
} as unknown as McpConnect;

/** What `/api/connector-settings` holds, and what was written to it. */
let hook = {
  webhookUrl: null as string | null,
  webhookSchedule: false,
  webhookTaskComplete: false,
};
let writes: unknown[] = [];
let refuse: { status: number; error: string } | null = null;
const answer = (status: number, body: unknown) => ({
  ok: status < 400,
  status,
  json: async () => body,
});

let host: HTMLElement;
let root: Root;
beforeEach(async () => {
  hook = {
    webhookUrl: null,
    webhookSchedule: false,
    webhookTaskComplete: false,
  };
  writes = [];
  refuse = null;
  (globalThis as { fetch?: unknown }).fetch = jest.fn(
    async (_url: string, init?: RequestInit) => {
      if (init?.method !== "PATCH") return answer(200, hook);
      const body = JSON.parse(String(init.body));
      writes.push(body);
      if (refuse) return answer(refuse.status, { error: refuse.error });
      hook = { ...body, webhookUrl: body.webhookUrl || null };
      return answer(200, hook);
    }
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(h(ApiAccess, { mcp })));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the Needt API sheet", () => {
  it("shows the MCP URL with a copy button", () => {
    const urls = [...host.querySelectorAll("[data-cn-url]")].map(
      (n) => n.textContent
    );
    expect(urls).toContain("https://mcp.needt.app/mcp");
    expect(host.querySelectorAll("[data-cn-copy-url]").length).toBe(2);
  });

  it("asks for a name, then creates a named token through the hook", async () => {
    act(() =>
      host.querySelector<HTMLButtonElement>("[data-cn-newkey]")?.click()
    );
    const input = host.querySelector<HTMLInputElement>("#cn-token-name");
    expect(input?.placeholder).toBe("Chrome");
    const button = host.querySelector<HTMLButtonElement>("[data-cn-genkey]");
    expect(button?.disabled).toBe(true);
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )?.set?.call(input, " Grok Bot ");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-cn-genkey]")?.click();
    });
    expect(makeToken).toHaveBeenCalledWith("Grok Bot");
  });

  it("links to the connector API docs", () => {
    const a = host.querySelector<HTMLAnchorElement>("[data-cn-api-docs]");
    expect(a?.href).toBe(API_DOCS_URL);
    expect(API_DOCS_URL).toBe("https://needt.app/resources/api/");
  });
});

describe("the webhook field", () => {
  const field = () => host.querySelector<HTMLInputElement>("#cn-webhook-url")!;
  const save = () =>
    host.querySelector<HTMLButtonElement>("[data-cn-webhook-save]")!;
  const clear = () =>
    host.querySelector<HTMLButtonElement>("[data-cn-webhook-clear]");
  const alert = () => host.querySelector("[role='alert']")?.textContent;
  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )?.set?.call(field(), value);
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const press = (button: HTMLButtonElement) => act(async () => button.click());

  it("saves an address with both events on", async () => {
    expect(save().disabled).toBe(true);
    expect(clear()).toBeNull();
    type(" https://example.com/hook ");
    await press(save());
    expect(writes).toEqual([
      {
        webhookUrl: "https://example.com/hook",
        webhookSchedule: true,
        webhookTaskComplete: true,
      },
    ]);
    expect(field().value).toBe("https://example.com/hook");
    expect(clear()).not.toBeNull();
  });

  it("clears the saved address", async () => {
    type("https://example.com/hook");
    await press(save());
    await press(clear()!);
    expect(writes.at(-1)).toMatchObject({ webhookUrl: "" });
    expect(field().value).toBe("");
    expect(clear()).toBeNull();
  });

  it("says what is wrong with a bad address and sends nothing", async () => {
    type("example.com/hook");
    await press(save());
    expect(alert()).toContain("Enter a full address");
    expect(writes).toEqual([]);
    type("https://example.com/hook");
    expect(alert()).toBeUndefined();
  });

  it("shows why the server refused an address", async () => {
    refuse = { status: 400, error: "Needt can't reach that address." };
    type("http://10.0.0.5/hook");
    await press(save());
    expect(alert()).toBe("Needt can't reach that address.");
    expect(field().value).toBe("http://10.0.0.5/hook");
  });

  it("shows a plain line when the save fails", async () => {
    refuse = { status: 500, error: "Failed to update connector settings" };
    type("https://example.com/hook");
    await press(save());
    expect(alert()).toBe("Couldn't save the address. Try again.");
  });
});
