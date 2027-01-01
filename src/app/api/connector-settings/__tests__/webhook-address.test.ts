import { NextRequest } from "next/server";

import { PATCH } from "../route";

const current = { webhookUrl: null as string | null };
const update = jest.fn(async ({ data }: { data: object }) => ({
  ...current,
  tokenHash: null,
  ...data,
}));

jest.mock("@/lib/prisma", () => ({
  prisma: {
    connectorSettings: { update: (a: { data: object }) => update(a) },
  },
}));
jest.mock("@/services/connectors/auth", () => ({
  ensureConnectorSettings: async () => current,
}));
jest.mock("@/lib/auth/api-auth", () => ({
  authenticateRequest: async () => ({ userId: "u1" }),
}));
jest.mock("@/lib/sandbox/guard", () => ({ refuseSandbox: async () => null }));
jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

const patch = async (webhookUrl: string) => {
  // The handler always answers; its inferred type also allows undefined.
  const res = (await PATCH(
    new NextRequest("http://localhost/api/connector-settings", {
      method: "PATCH",
      body: JSON.stringify({ webhookUrl, webhookTaskComplete: true }),
    })
  ))!;
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  update.mockClear();
  current.webhookUrl = null;
});

describe("saving a webhook address", () => {
  it.each([
    "not a url",
    "ftp://example.com/x",
    "https://name:word@example.com/x",
    "http://127.0.0.1/x",
    "http://[::1]/x",
    "http://10.0.0.5/x",
  ])("refuses %s", async (url) => {
    const res = await patch(url);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("BAD_WEBHOOK_URL");
    expect(update).not.toHaveBeenCalled();
  });

  it("saves a public address", async () => {
    const res = await patch(" https://93.184.215.14/hook ");
    expect(res.status).toBe(200);
    expect(res.body.webhookUrl).toBe("https://93.184.215.14/hook");
  });

  it("clears it", async () => {
    current.webhookUrl = "https://93.184.215.14/hook";
    const res = await patch("");
    expect(res.status).toBe(200);
    expect(res.body.webhookUrl).toBeNull();
  });

  it("does not check an address that was already saved", async () => {
    current.webhookUrl = "http://127.0.0.1/old";
    expect((await patch("http://127.0.0.1/old")).status).toBe(200);
  });
});
