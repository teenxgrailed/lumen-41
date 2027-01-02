/**
 * @jest-environment jsdom
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { ImapForm } from "../ImapForm";
import { buildItems, connectPlan } from "../derive";
import { imapGuess, mailboxRefusal } from "../imap";
import { strings } from "../strings";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const onSuccess = jest.fn();
const fetchMock = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = fetchMock;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const mount = (props: Partial<Parameters<typeof ImapForm>[0]> = {}) =>
  act(() =>
    root.render(h(ImapForm, { onSuccess, onCancel: jest.fn(), ...props }))
  );
const input = (id: string) =>
  host.querySelector<HTMLInputElement>(`#cn-imap-${id}`)!;
const type = (id: string, value: string) =>
  act(() => {
    const el = input(id);
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
const submit = async () => {
  await act(async () => {
    host.querySelector<HTMLButtonElement>("[data-cn-imap-connect]")!.click();
  });
};
const sent = () => JSON.parse(fetchMock.mock.calls[0][1].body);
const note = () => host.querySelector("[data-cn-imap-note]")?.textContent;

describe("the IMAP form", () => {
  it("fills server and user name from the address and sends them", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    mount();
    type("address", "emily@icloud.com");
    expect(input("host").value).toBe("imap.mail.me.com");
    expect(input("user").value).toBe("emily");
    type("password", "abcd-efgh");
    await submit();

    expect(fetchMock.mock.calls[0][0]).toBe("/api/mail/accounts");
    expect(sent()).toEqual({
      address: "emily@icloud.com",
      host: "imap.mail.me.com",
      port: 993,
      secure: true,
      username: "emily",
      password: "abcd-efgh",
    });
    expect(onSuccess).toHaveBeenCalled();
  });

  it("turns SSL/TLS off for port 143", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    mount();
    type("address", "me@own.example");
    type("host", "mail.own.example");
    type("port", "143");
    type("password", "x");
    await submit();
    expect(sent()).toMatchObject({
      port: 143,
      secure: false,
      username: "me@own.example",
    });
  });

  it("repairs a password without asking for the settings again", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    mount({
      address: "me@own.example",
      settings: {
        host: "mail.own.example",
        port: 993,
        secure: true,
        username: "me",
      },
    });
    expect(input("address").readOnly).toBe(true);
    expect(input("password").value).toBe("");
    type("password", "new");
    await submit();
    expect(sent()).toMatchObject({
      address: "me@own.example",
      host: "mail.own.example",
      username: "me",
      password: "new",
    });
  });

  it("asks for every field before sending", async () => {
    mount();
    await submit();
    expect(note()).toBe(strings.imapMissing);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [{ error: "Could not connect to this IMAP account." }, strings.imapRefused],
    [{ error: "x", entitlement: { limit: 0 } }, strings.imapPro],
    [{ error: "x", entitlement: { limit: 3 } }, strings.imapLimit(3)],
  ])("says why it was refused: %j", async (body, text) => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => body,
    });
    mount();
    type("address", "me@fastmail.com");
    type("password", "x");
    await submit();
    expect(note()).toBe(text);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});

describe("before the form opens", () => {
  const answers = (body: unknown) =>
    fetchMock.mockResolvedValue({ ok: true, json: async () => body });

  it("refuses a plan without mail, or a full one, and passes the rest", async () => {
    answers({ allowed: false, limit: 0 });
    await expect(mailboxRefusal()).resolves.toBe(strings.imapPro);
    expect(fetchMock).toHaveBeenCalledWith("/api/mail/accounts/entitlement");
    answers({ allowed: false, limit: 3 });
    await expect(mailboxRefusal()).resolves.toBe(strings.imapLimit(3));
    answers({ allowed: true, limit: 3 });
    await expect(mailboxRefusal()).resolves.toBeNull();
  });

  it("names the mailbox it repairs", async () => {
    answers({ allowed: true });
    await mailboxRefusal("me+a@own.example");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/mail/accounts/entitlement?address=me%2Ba%40own.example"
    );
  });

  it("lets the form open when the question fails", async () => {
    fetchMock.mockRejectedValue(new TypeError("offline"));
    await expect(mailboxRefusal()).resolves.toBeNull();
  });
});

describe("the Other mail card", () => {
  it("opens the form, and carries a broken mailbox's settings", () => {
    const settings = {
      host: "imap.fastmail.com",
      port: 993,
      secure: true,
      username: "me@fastmail.com",
    };
    const item = buildItems(
      [],
      [],
      [
        {
          provider: "imap",
          kind: "mail",
          state: "error",
          label: "me@fastmail.com",
          detail: "Needs reconnecting",
          accountId: "m1",
          lastSync: null,
          imap: settings,
        },
      ]
    ).find((i) => i.slug === "imap-mail")!;

    expect(item).toMatchObject({ state: "disconnected", imap: settings });
    expect(connectPlan(item)).toEqual({ kind: "imap" });
  });

  it("suggests nothing it does not know", () => {
    expect(imapGuess("me@own.example")).toMatchObject({
      host: "",
      hostHint: "imap.own.example",
    });
  });
});
