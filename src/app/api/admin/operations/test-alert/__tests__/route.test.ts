/**
 * "Send a test alert". The route, the service, the alert mail path and the
 * template are real; Resend (EmailService), Redis, Sentry and the database
 * are faked. No mail leaves this test.
 */
import { NextRequest, NextResponse } from "next/server";

import * as Sentry from "@sentry/node";

import { EmailService } from "@/lib/email/email-service";
import { prisma } from "@/lib/prisma";

import { GET, POST } from "../route";

const requireAdmin = jest.fn();

jest.mock("@/lib/auth/api-auth", () => ({
  requireAdmin: (req: NextRequest) => requireAdmin(req),
}));
jest.mock("@sentry/node", () => ({
  captureMessage: jest.fn(),
  captureException: jest.fn(),
}));
jest.mock("@/lib/app-config", () => ({ APP_NAME: "Needt" }));
jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));
jest.mock("@/lib/email/email-service", () => ({
  EmailService: {
    sendEmail: jest.fn(),
    formatSender: jest.fn(),
  },
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    creemCheckoutAttempt: {
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn(),
    },
  },
}));

const slots = new Set<string>();
let redisDown: "no" | "refuses" | "hangs" = "no";
const redisSet = jest.fn(async (...args: unknown[]) => {
  const key = String(args[0]);
  if (redisDown === "refuses") throw new Error("ECONNREFUSED");
  /* ioredis queues commands while Redis is down: no answer, no error. */
  if (redisDown === "hangs") return new Promise<null>(() => {});
  if (slots.has(key)) return null;
  slots.add(key);
  return "OK";
});
jest.mock("@/lib/queue/connection", () => ({
  getRedisConnection: () => ({
    set: (...args: unknown[]) => redisSet(...args),
  }),
}));

const sendEmail = EmailService.sendEmail as jest.Mock;
const formatSender = EmailService.formatSender as jest.Mock;

const request = (body?: unknown) =>
  new NextRequest("http://localhost/api/admin/operations/test-alert", {
    method: "POST",
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

beforeEach(() => {
  jest.clearAllMocks();
  slots.clear();
  redisDown = "no";
  requireAdmin.mockResolvedValue(null);
  sendEmail.mockResolvedValue({ jobId: "re_123" });
  formatSender.mockReturnValue("Needt <alerts@needt.app>");
  process.env.RESEND_API_KEY = "test-key";
  delete process.env.NEEDT_ALERT_EMAIL;
});

afterAll(() => {
  delete process.env.RESEND_API_KEY;
});

describe("POST /api/admin/operations/test-alert", () => {
  it.each([401, 403])(
    "passes the %i of requireAdmin on and does nothing",
    async (status) => {
      requireAdmin.mockResolvedValue(
        NextResponse.json({ error: "No" }, { status })
      );

      expect((await POST(request())).status).toBe(status);
      expect((await GET(request())).status).toBe(status);
      expect(redisSet).not.toHaveBeenCalled();
      expect(sendEmail).not.toHaveBeenCalled();
    }
  );

  it("hands one marked test mail to Resend, to hello@needt.app", async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      sent: true,
      to: "hello@needt.app",
      messageId: "re_123",
    });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.to).toBe("hello@needt.app");
    expect(mail.subject).toBe(
      "Needt critical: TEST ONLY, nobody paid. This checks that Needt alert mail reaches this inbox."
    );
    expect(mail.text).toContain("TEST ONLY, nobody paid.");
    expect(mail.text).toContain("Needt operations alert.");
    expect(mail.html).toContain("Critical alert");
    expect(mail.text).not.toMatch(/Account|checkout|CHF|\$/i);
  });

  it("follows NEEDT_ALERT_EMAIL like a payment alert, and says so", async () => {
    process.env.NEEDT_ALERT_EMAIL = " owner@needt.app ";

    await POST(request());

    expect(sendEmail.mock.calls[0][0].to).toBe("owner@needt.app");
    expect(await (await GET(request())).json()).toEqual({
      to: "owner@needt.app",
    });
  });

  it("ignores an address or a text in the request", async () => {
    await POST(request({ to: "someone@example.com", message: "Hi" }));

    const mail = sendEmail.mock.calls[0][0];
    expect(mail.to).toBe("hello@needt.app");
    expect(mail.text).not.toContain("someone@example.com");
  });

  it("sends at most one a minute across instances", async () => {
    await POST(request());
    const second = await POST(request());

    expect(second.status).toBe(429);
    expect(second.headers.get("Retry-After")).toBe("60");
    expect((await second.json()).error).toBe(
      "Wait a minute before the next test."
    );
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(redisSet).toHaveBeenLastCalledWith(
      "needt:admin-test-alert",
      "1",
      "EX",
      60,
      "NX"
    );
  });

  it("refuses when Redis answers with an error", async () => {
    redisDown = "refuses";

    const response = await POST(request());

    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatch(/Redis did not answer/);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("refuses when Redis does not answer at all", async () => {
    redisDown = "hangs";
    jest.useFakeTimers();
    try {
      const pending = POST(request());
      await jest.advanceTimersByTimeAsync(10_000);
      expect((await pending).status).toBe(503);
      expect(sendEmail).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    ["the API key", () => delete process.env.RESEND_API_KEY, /API_KEY/],
    [
      "the sender",
      () =>
        formatSender.mockImplementation(() => {
          throw new Error("RESEND_FROM_EMAIL is required to send email");
        }),
      /FROM_EMAIL/,
    ],
  ])(
    "says Resend is not configured without %s, and keeps the minute",
    async (_, take, which) => {
      take();

      const response = await POST(request());
      const body = await response.json();

      expect(response.status).toBe(503);
      expect(body.error).toMatch(/^Resend is not configured\./);
      expect(body.error).toMatch(which);
      expect(redisSet).not.toHaveBeenCalled();
      expect(sendEmail).not.toHaveBeenCalled();
    }
  );

  it("does not call a dropped mail a success", async () => {
    sendEmail.mockResolvedValue({ jobId: "" });

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.sent).toBe(false);
    expect(body.error).toMatch(/treat it as not sent/);
  });

  it("says it failed when Resend refuses, without the provider's text", async () => {
    sendEmail.mockRejectedValue(new Error("Resend API error: bad domain"));

    const response = await POST(request());
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.sent).toBe(false);
    expect(body.error).toMatch(/^Failed\./);
    expect(body.error).not.toContain("bad domain");
  });

  it("leaves real alert slots, Sentry and billing rows alone", async () => {
    await POST(request());
    sendEmail.mockRejectedValue(new Error("down"));
    slots.clear();
    await POST(request());

    expect(redisSet).toHaveBeenCalledTimes(2);
    for (const [key] of redisSet.mock.calls) {
      expect(key).not.toContain("needt:operations-alert");
    }
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();
    for (const call of Object.values(prisma.creemCheckoutAttempt)) {
      expect(call).not.toHaveBeenCalled();
    }
  });
});
