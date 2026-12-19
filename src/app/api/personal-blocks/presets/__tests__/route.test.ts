import { NextRequest } from "next/server";

import { GET } from "../route";

const authenticateRequest = jest.fn();
const personalPresetsVisible = jest.fn();

jest.mock("@/lib/auth/api-auth", () => ({
  authenticateRequest: (...args: unknown[]) => authenticateRequest(...args),
}));
jest.mock("@/lib/feature-flags", () => ({
  personalPresetsVisible: (...args: unknown[]) =>
    personalPresetsVisible(...args),
}));

const request = () =>
  new NextRequest("http://localhost/api/personal-blocks/presets");

beforeEach(() => {
  jest.clearAllMocks();
});

describe("GET /api/personal-blocks/presets", () => {
  it("says hidden when the flag is off (the normal state)", async () => {
    authenticateRequest.mockResolvedValue({ userId: "u1" });
    personalPresetsVisible.mockResolvedValue(false);
    const res = await GET(request());
    expect(await res.json()).toEqual({ visible: false });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(personalPresetsVisible).toHaveBeenCalledWith("u1");
  });

  it("says visible when the flag is on for the account", async () => {
    authenticateRequest.mockResolvedValue({ userId: "u1" });
    personalPresetsVisible.mockResolvedValue(true);
    const res = await GET(request());
    expect(await res.json()).toEqual({ visible: true });
  });

  it("passes an auth failure through", async () => {
    const denied = new Response("no", { status: 401 });
    authenticateRequest.mockResolvedValue({ response: denied });
    const res = await GET(request());
    expect(res.status).toBe(401);
    expect(personalPresetsVisible).not.toHaveBeenCalled();
  });
});
