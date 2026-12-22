import { getToken } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";

import { POST as confirm } from "@/app/api/auth/email-verification/add-email/confirm/route";
import { POST as request } from "@/app/api/auth/email-verification/add-email/route";

import { confirmAddedEmail, requestAddEmail } from "@/lib/email/add-email";
import {
  accountRule,
  enforceRateLimits,
  ipRule,
} from "@/lib/security/rate-limit";

jest.mock("next-auth/jwt", () => ({ getToken: jest.fn() }));
jest.mock("@/lib/auth/auth-secret", () => ({ authSecret: () => "secret" }));
jest.mock("@/lib/email/add-email", () => ({
  requestAddEmail: jest.fn(),
  confirmAddedEmail: jest.fn(),
}));
jest.mock("@/lib/public-url", () => ({
  publicRequestUrl: () => new URL("https://use.needt.app"),
}));
jest.mock("@/lib/security/rate-limit", () => ({
  accountRule: jest.fn((value: string, namespace: string, limit: number) => ({
    value,
    namespace,
    limit,
  })),
  ipRule: jest.fn((_r: unknown, namespace: string, limit: number) => ({
    namespace,
    limit,
  })),
  enforceRateLimits: jest.fn(),
}));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const post = (path: string, body?: object) =>
  new NextRequest(`http://localhost/api/auth/email-verification/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(enforceRateLimits).mockResolvedValue(null as never);
  jest.mocked(requestAddEmail).mockResolvedValue("sent");
  jest
    .mocked(confirmAddedEmail)
    .mockResolvedValue({ status: "verified", trial: true });
  jest.mocked(getToken).mockResolvedValue({ sub: "x-user" });
});

describe("POST add-email", () => {
  it("needs a session", async () => {
    jest.mocked(getToken).mockResolvedValue(null);
    const res = await request(post("add-email", { email: "a@b.co" }));
    expect(res.status).toBe(401);
    expect(requestAddEmail).not.toHaveBeenCalled();
  });

  it("refuses what is not an address, before any mail", async () => {
    const res = await request(post("add-email", { email: "nope" }));
    expect(res.status).toBe(400);
    expect(requestAddEmail).not.toHaveBeenCalled();
  });

  it("asks for the session account and the normalised address", async () => {
    const res = await request(
      post("add-email", { email: " New@Example.com " })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: true });
    expect(requestAddEmail).toHaveBeenCalledWith({
      userId: "x-user",
      email: "new@example.com",
      baseUrl: "https://use.needt.app",
    });
  });

  it("is rate-limited per IP, per account, per minute and per address", async () => {
    await request(post("add-email", { email: "new@example.com" }));
    expect(ipRule).toHaveBeenCalledWith(
      expect.anything(),
      "add-email:ip",
      10,
      3600
    );
    expect(accountRule).toHaveBeenCalledWith(
      "x-user",
      "add-email:account",
      3,
      3600
    );
    expect(accountRule).toHaveBeenCalledWith(
      "x-user",
      "add-email:cooldown",
      1,
      60
    );
    expect(accountRule).toHaveBeenCalledWith(
      "new@example.com",
      "add-email:target",
      3,
      86400
    );
  });

  it("stops at the limit without mailing", async () => {
    jest
      .mocked(enforceRateLimits)
      .mockResolvedValue(NextResponse.json({}, { status: 429 }) as never);
    const res = await request(post("add-email", { email: "new@example.com" }));
    expect(res.status).toBe(429);
    expect(requestAddEmail).not.toHaveBeenCalled();
  });

  it("an account that has an address cannot use it (409)", async () => {
    jest.mocked(requestAddEmail).mockResolvedValue("not_eligible");
    const res = await request(post("add-email", { email: "new@example.com" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      sent: false,
      error: "email-already-set",
    });
  });

  it("gives the same answer whatever the library decided about the address", async () => {
    // New and already-taken addresses both come back from the library as
    // "sent"; the route adds nothing that could tell them apart.
    const a = await request(post("add-email", { email: "new@example.com" }));
    const b = await request(post("add-email", { email: "taken@example.com" }));
    expect(a.status).toBe(b.status);
    expect(await a.json()).toEqual(await b.json());
  });

  it("answers 503 when the mail fails", async () => {
    jest.mocked(requestAddEmail).mockRejectedValue(new Error("down"));
    const res = await request(post("add-email", { email: "new@example.com" }));
    expect(res.status).toBe(503);
  });
});

describe("POST add-email/confirm", () => {
  const link = { email: "new@example.com", token: "tok" };

  it("without a session the link is not spent", async () => {
    jest.mocked(getToken).mockResolvedValue(null);
    const res = await confirm(post("add-email/confirm", link));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ status: "signin_required" });
    expect(confirmAddedEmail).not.toHaveBeenCalled();
  });

  it("confirms for the session account only, never one named in the body", async () => {
    const res = await confirm(
      post("add-email/confirm", { ...link, userId: "someone-else" })
    );
    expect(await res.json()).toEqual({ status: "verified", trial: true });
    expect(confirmAddedEmail).toHaveBeenCalledWith({
      userId: "x-user",
      email: "new@example.com",
      token: "tok",
    });
  });

  it("needs both halves of the link", async () => {
    const res = await confirm(post("add-email/confirm", { email: "a@b.co" }));
    expect(res.status).toBe(400);
    expect(confirmAddedEmail).not.toHaveBeenCalled();
  });

  it("is rate-limited per IP", async () => {
    await confirm(post("add-email/confirm", link));
    expect(ipRule).toHaveBeenCalledWith(
      expect.anything(),
      "add-email-confirm:ip",
      20,
      3600
    );
  });
});
