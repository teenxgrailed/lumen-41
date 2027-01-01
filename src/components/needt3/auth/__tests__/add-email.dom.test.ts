/**
 * @jest-environment jsdom
 *
 * "Add your email": the step for an account that signed in without an address
 * (X), on both faces, inside the gate, and the page its link opens.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { EmailVerificationGate } from "@/components/auth/EmailVerificationGate";

import { AddEmailScreen } from "../AddEmailScreen";
import { V3ConfirmEmailRoute } from "../ConfirmEmailRoute";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/lib/needt3/fonts", () => ({ V3_FONT_CLASSES: "" }));
jest.mock("@/styles/auth-entry.css", () => ({}), { virtual: true });
jest.mock(
  "lucide-react",
  () =>
    new Proxy(
      { __esModule: true },
      { get: (t, k) => (k in t ? (t as never)[k] : () => null) }
    )
);
jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));
jest.mock("@/lib/notifications", () => ({
  notify: { success: jest.fn(), error: jest.fn() },
}));
const signOut = jest.fn();
jest.mock("@/lib/auth/client-sign-out", () => ({
  signOutOfNeedt: (to: string) => signOut(to),
}));

type Answer = { status: number; body?: unknown } | "throw";
let answers: Record<string, Answer> = {};
const fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
  void init;
  const answer = answers[url] ?? { status: 404 };
  if (answer === "throw") throw new Error("offline");
  return {
    ok: answer.status >= 200 && answer.status < 300,
    status: answer.status,
    json: async () => answer.body ?? {},
  };
});
const assign = jest.fn();
const reload = jest.fn();

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  jest.clearAllMocks();
  answers = {};
  (globalThis as { fetch?: unknown }).fetch = fetchMock;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      href: "http://localhost/today",
      pathname: "/auth/confirm-email",
      search: "?email=ana%40example.com&token=tok&add=1",
      origin: "http://localhost",
      host: "localhost",
      protocol: "http:",
      assign,
      reload,
    },
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }),
  });
  jest
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockImplementation(() => null);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  jest.restoreAllMocks();
  act(() => root.unmount());
  host.remove();
});

const q = <T extends Element>(sel: string) => host.querySelector<T>(sel);
const screen = () => q("[data-auth-screen]")?.getAttribute("data-auth-screen");
const click = (sel: string) =>
  act(async () => {
    q<HTMLElement>(sel)!.dispatchEvent(
      new MouseEvent("click", { bubbles: true })
    );
  });
const type = (el: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
const field = () => q<HTMLInputElement>('input[aria-label="Email"]')!;
const ADD = "/api/auth/email-verification/add-email";
const ADD_CONFIRM = "/api/auth/email-verification/add-email/confirm";
const STATUS = "/api/auth/email-verification/status";

describe.each(["desktop", "phone"] as const)("on the %s face", (ui) => {
  const mount = () =>
    act(async () => {
      root.render(
        h(AddEmailScreen, {
          linksFor: () => [],
          onSignOut: () => signOut("/start"),
          initialUi: ui,
          uiForced: true,
        })
      );
    });

  it("asks for an email on the sign-in's card", async () => {
    await mount();
    expect(screen()).toBe("add-email");
    expect(host.textContent).toContain("Add your email");
    expect(host.textContent).toContain("Your sign-in didn’t share an email");
    expect(field().type).toBe("email");
  });

  it("refuses an empty or malformed address without asking the server", async () => {
    await mount();
    await click("[data-auth-add-email-send]");
    expect(host.textContent).toContain("Enter your email.");
    type(field(), "no-at-sign");
    await click("[data-auth-add-email-send]");
    expect(host.textContent).toContain("Include an @ in the address.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the typed address, then shows check-inbox with it", async () => {
    answers[ADD] = { status: 200, body: { sent: true } };
    await mount();
    type(field(), " Ana@Example.com ");
    await click("[data-auth-add-email-send]");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(ADD);
    expect(JSON.parse(String(init?.body))).toEqual({
      email: "Ana@Example.com",
    });
    expect(screen()).toBe("check-inbox");
    // Same words whether or not the address could be used (point 11).
    expect(host.textContent).toContain(
      "If Ana@Example.com can be used, we sent a link to it."
    );
    expect(host.textContent).not.toContain("We sent a link");
    // "Send again" waits out the countdown the server enforces.
    expect(q<HTMLButtonElement>("[data-auth-resend-confirm]")!.disabled).toBe(
      true
    );
  });

  it("lets the person fix a typo after sending", async () => {
    answers[ADD] = { status: 200, body: { sent: true } };
    await mount();
    type(field(), "ana@exmaple.com");
    await click("[data-auth-add-email-send]");
    await click("[data-auth-use-another]");
    expect(screen()).toBe("add-email");
    expect(signOut).not.toHaveBeenCalled();
  });

  it("says when it is rate-limited or fails, and stays on the form", async () => {
    answers[ADD] = { status: 429 };
    await mount();
    type(field(), "ana@example.com");
    await click("[data-auth-add-email-send]");
    expect(host.textContent).toContain("Too many requests, try again later");
    expect(screen()).toBe("add-email");
    answers[ADD] = { status: 503 };
    await click("[data-auth-add-email-send]");
    expect(host.textContent).toContain("Couldn’t send the link");
  });

  it("shows a failed Send again on the check-inbox screen itself", async () => {
    jest.useFakeTimers();
    try {
      answers[ADD] = { status: 200, body: { sent: true } };
      await mount();
      type(field(), "ana@example.com");
      await click("[data-auth-add-email-send]");
      expect(screen()).toBe("check-inbox");
      expect(host.textContent).not.toContain("Couldn’t send the link");
      // The countdown runs out, the resend fails: the person is told here.
      for (let i = 0; i < 60; i += 1) {
        await act(async () => {
          jest.advanceTimersByTime(1000);
        });
      }
      answers[ADD] = { status: 503 };
      await click("[data-auth-resend-confirm]");
      expect(screen()).toBe("check-inbox");
      expect(host.textContent).toContain("Couldn’t send the link — try again");
      answers[ADD] = { status: 429 };
      await click("[data-auth-resend-confirm]");
      expect(host.textContent).toContain("Too many requests, try again later");
    } finally {
      jest.useRealTimers();
    }
  });

  it("asks for a fresh sign-in when the last one is too old", async () => {
    answers[ADD] = {
      status: 403,
      body: { code: "RECENT_AUTHENTICATION_REQUIRED" },
    };
    await mount();
    type(field(), "ana@example.com");
    await click("[data-auth-add-email-send]");
    expect(screen()).toBe("add-email");
    expect(host.textContent).toContain("sign in again");
    // The way back: the sign-in page, returning here, shown even though the
    // browser still holds the session that was just refused.
    await click("[data-auth-add-email-reauth]");
    expect(assign).toHaveBeenCalledWith(
      "/auth/signin?callbackUrl=" +
        encodeURIComponent(
          "/auth/confirm-email?email=ana%40example.com&token=tok&add=1"
        ) +
        "&reauth=1"
    );
  });

  it("an account that has an address by now moves on", async () => {
    answers[ADD] = { status: 409, body: { error: "email-already-set" } };
    await mount();
    type(field(), "ana@example.com");
    await click("[data-auth-add-email-send]");
    expect(reload).toHaveBeenCalled();
  });

  it("offers a way out: sign out", async () => {
    await mount();
    await click("[data-auth-sign-out]");
    expect(signOut).toHaveBeenCalledWith("/start");
  });
});

describe("the gate", () => {
  const mountGate = (email: string | null, verified = false) => {
    answers[STATUS] = {
      status: 200,
      body: { email, verified, required: true },
    };
    return act(async () => {
      root.render(
        h(EmailVerificationGate, {
          initialStatus: { email, verified, required: true },
          ui: { initialUi: "desktop", uiForced: true },
        })
      );
    });
  };

  it("asks an account with no email for one, not for a link nobody sent", async () => {
    await mountGate(null);
    expect(screen()).toBe("add-email");
  });

  it("still shows check-inbox when the account has an address", async () => {
    await mountGate("ana@example.com");
    expect(screen()).toBe("check-inbox");
  });
});

describe("the link of Add your email", () => {
  const mountLink = () =>
    act(async () => {
      root.render(
        h(V3ConfirmEmailRoute, {
          email: "ana@example.com",
          token: "tok",
          add: true,
          initialUi: "desktop",
          uiForced: true,
        })
      );
    });

  it("confirms through its own route and continues to Today", async () => {
    answers[ADD_CONFIRM] = {
      status: 200,
      body: { status: "verified", trial: true },
    };
    await mountLink();
    await click("[data-auth-confirm]");
    expect(fetchMock.mock.calls[0][0]).toBe(ADD_CONFIRM);
    expect(screen()).toBe("confirm-confirmed");
    await click("[data-auth-continue]");
    expect(assign).toHaveBeenCalledWith("/today");
  });

  it("without the account's session it asks to sign in and spends nothing", async () => {
    answers[ADD_CONFIRM] = { status: 401, body: { status: "signin_required" } };
    await mountLink();
    await click("[data-auth-confirm]");
    expect(screen()).toBe("confirm-signin");
    await click("[data-auth-sign-in]");
    // Sign-in returns to this very link (a same-origin callbackUrl).
    expect(assign).toHaveBeenCalledWith(
      "/auth/signin?callbackUrl=" +
        encodeURIComponent(
          "/auth/confirm-email?email=ana%40example.com&token=tok&add=1"
        ) +
        "&reauth=1"
    );
  });

  it("signed in as a different account: says so and offers to switch, with the way back", async () => {
    answers[ADD_CONFIRM] = { status: 200, body: { status: "other_account" } };
    await mountLink();
    await click("[data-auth-confirm]");
    expect(screen()).toBe("confirm-otheraccount");
    expect(host.textContent).toContain("different Needt account");
    // Not a dead end and not a loop: sign out, then sign in and come back.
    expect(q("[data-auth-open-needt]")).toBeNull();
    await click("[data-auth-switch-account]");
    expect(signOut).toHaveBeenCalledWith(
      "/auth/signin?callbackUrl=" +
        encodeURIComponent(
          "/auth/confirm-email?email=ana%40example.com&token=tok&add=1"
        ) +
        "&reauth=1"
    );
  });

  it("a dead link sends the person back to the app, not to a resend that cannot work", async () => {
    answers[ADD_CONFIRM] = { status: 200, body: { status: "invalid" } };
    await mountLink();
    await click("[data-auth-confirm]");
    expect(screen()).toBe("confirm-invalid");
    expect(q("[data-auth-resend-confirm]")).toBeNull();
    await click("[data-auth-open-needt]");
    expect(assign).toHaveBeenCalledWith("/");
  });
});
