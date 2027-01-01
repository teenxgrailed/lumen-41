/**
 * @jest-environment jsdom
 *
 * A browser that already gets pushes saves its subscription again when the app
 * opens, and nothing else: it never asks and never subscribes.
 */
import { resumeWebPush } from "@/lib/needt3/hooks/push";

const requestPermission = jest.fn();
const subscribe = jest.fn();
const getSubscription = jest.fn();
const fetchMock = jest.fn();
const subscription = {
  toJSON: () => ({ endpoint: "https://push.example/1", keys: {} }),
};

function browser(permission: string) {
  Object.assign(window, {
    PushManager: class {},
    Notification: { permission, requestPermission },
  });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: async () => ({
        active: {},
        pushManager: { getSubscription, subscribe },
      }),
    },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = fetchMock as unknown as typeof fetch;
  fetchMock.mockResolvedValue({ ok: true, status: 201 });
  getSubscription.mockResolvedValue(subscription);
});
afterEach(() => {
  expect(requestPermission).not.toHaveBeenCalled();
  expect(subscribe).not.toHaveBeenCalled();
});

describe("resumeWebPush", () => {
  it("saves the subscription the browser still holds", async () => {
    browser("granted");
    expect(await resumeWebPush()).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/push-subscriptions",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(subscription.toJSON()),
      })
    );
  });

  it("does nothing after Turn off, which removes the subscription", async () => {
    browser("granted");
    getSubscription.mockResolvedValue(null);
    expect(await resumeWebPush()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["default", "denied"])("does nothing when it is %s", async (p) => {
    browser(p);
    expect(await resumeWebPush()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is quiet on a device whose session has ended", async () => {
    browser("granted");
    fetchMock.mockResolvedValue({ ok: false, status: 401 });
    expect(await resumeWebPush()).toBe(false);
  });
});
