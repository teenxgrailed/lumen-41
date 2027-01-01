import { NextRequest } from "next/server";

import * as eventsRoute from "@/app/api/calendar/outlook/events/route";

import { accountNeedsReconnect } from "@/lib/account-reconnect";
import { MicrosoftSignInUnavailableError } from "@/lib/microsoft-unavailable";
import { updateOutlookEvent } from "@/lib/outlook-calendar";
import { syncOutlookCalendar } from "@/lib/outlook-sync";
import { prisma } from "@/lib/prisma";
import { TokenManager } from "@/lib/token-manager";

jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("@/lib/auth", () => ({
  getOutlookCredentials: async () => ({ clientId: "id", clientSecret: "s" }),
}));
jest.mock("@/lib/auth/api-auth", () => ({
  authenticateRequest: async () => ({ userId: "u" }),
}));
jest.mock("@/lib/connected-account-secrets", () => ({
  openConnectedAccountTokens: (row: object) => row,
  sealConnectedAccountTokens: (row: object) => row,
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    connectedAccount: { findUnique: jest.fn(), update: jest.fn() },
    calendarEvent: { findFirst: jest.fn() },
  },
}));
jest.mock("@/lib/calendar-db", () => ({
  getEvent: jest.fn(async () => ({ id: "row", feed: { userId: "u" } })),
  validateEvent: jest.fn(async () => ({
    externalEventId: "x",
    feed: { id: "f", url: "cal", accountId: "a", syncToken: null },
  })),
  deleteCalendarEvent: jest.fn(),
}));
jest.mock("@/lib/outlook-calendar", () => ({
  updateOutlookEvent: jest.fn(),
  createOutlookEvent: jest.fn(),
  deleteOutlookEvent: jest.fn(),
  getOutlookClient: jest.fn(async () => ({})),
}));
jest.mock("@/lib/outlook-sync", () => ({ syncOutlookCalendar: jest.fn() }));
jest.mock("@/lib/queue/enqueue", () => ({
  enqueueCalendarSync: jest.fn(async () => null),
}));

const answer = (status: number, body: object = {}) =>
  new Response(JSON.stringify(body), { status });
const GOOD = { access_token: "a", refresh_token: "r", expires_in: 3600 };
const refresh = () => TokenManager.getInstance().refreshOutlookTokens("a", "u");
const put = () =>
  eventsRoute.PUT(
    new NextRequest("http://localhost/api/calendar/outlook/events", {
      method: "PUT",
      body: JSON.stringify({ eventId: "row", title: "New" }),
    })
  );

const fetchMock = jest.fn();
const originalFetch = global.fetch;

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock;
  const account = { id: "a", refreshToken: "r", expiresAt: new Date(0) };
  jest
    .mocked(prisma.connectedAccount.findUnique)
    .mockResolvedValue(account as never);
  jest
    .mocked(prisma.connectedAccount.update)
    .mockResolvedValue(account as never);
});
afterAll(() => {
  global.fetch = originalFetch;
});

describe("a passing Microsoft failure", () => {
  it("is tried again and then succeeds", async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(answer(503))
      .mockResolvedValueOnce(answer(200, GOOD));
    await expect(refresh()).resolves.not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("is not a dead sign-in, after three tries or without a network", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(refresh()).rejects.toThrow(MicrosoftSignInUnavailableError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not repeat a revoked grant", async () => {
    fetchMock.mockResolvedValue(answer(400, { error: "invalid_grant" }));
    await expect(refresh()).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not mark the calendar account for reconnecting", () => {
    const error = new MicrosoftSignInUnavailableError(503).message;
    expect(accountNeedsReconnect([{ enabled: true, error }])).toBe(false);
    expect(
      accountNeedsReconnect([
        { enabled: true, error: "Failed to refresh tokens" },
      ])
    ).toBe(true);
  });

  it("answers an edit with 503 and a retry hint, not a generic error", async () => {
    jest
      .mocked(updateOutlookEvent)
      .mockRejectedValue(new MicrosoftSignInUnavailableError(503));
    const response = await put();
    expect(response?.status).toBe(503);
    expect(response?.headers.get("Retry-After")).toBe("60");
  });

  it("keeps a saved edit when only the read back fails", async () => {
    jest.mocked(updateOutlookEvent).mockResolvedValue({ id: "x" } as never);
    jest
      .mocked(syncOutlookCalendar)
      .mockRejectedValue(new MicrosoftSignInUnavailableError(503));
    const response = await put();
    expect(response?.status).toBe(202);
  });
});
