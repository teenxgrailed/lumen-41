/**
 * @jest-environment jsdom
 *
 * "Turn on reminders" in the setup asks for the permission, and the app's first
 * start subscribes the browser. The button used to change a setting only, and
 * no reminder ever arrived.
 */
import { askForReminders, startWantedPush } from "@/lib/needt3/hooks/push";

const requestPermission = jest.fn();
const subscribe = jest.fn();
const fetchMock = jest.fn();
const saved = { toJSON: () => ({ endpoint: "https://push.example/1" }) };

function browser(permission: string, { push = true } = {}) {
  Object.assign(window, {
    Notification: { permission, requestPermission },
  });
  if (push) Object.assign(window, { PushManager: class {} });
  else delete (window as { PushManager?: unknown }).PushManager;
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: async () => ({
        active: {},
        pushManager: { getSubscription: async () => null, subscribe },
      }),
    },
  });
}
const userAgent = (value: string) =>
  Object.defineProperty(navigator, "userAgent", { configurable: true, value });

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
  userAgent("Mozilla/5.0 (Linux; Android 13) Chrome/130.0 Mobile");
  requestPermission.mockResolvedValue("granted");
  subscribe.mockResolvedValue(saved);
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => ({
    ok: true,
    status: init?.method === "POST" ? 201 : 200,
    json: async () => ({ configured: true, publicKey: "AQAB" }),
  }));
  global.fetch = fetchMock as unknown as typeof fetch;
});

const posts = () =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");

it("asks from the tap, and subscribes once there is an account", async () => {
  browser("default");
  await askForReminders();
  expect(requestPermission).toHaveBeenCalledTimes(1);
  expect(subscribe).not.toHaveBeenCalled();

  browser("granted");
  await expect(startWantedPush()).resolves.toBe(true);
  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(posts()).toHaveLength(1);
  // Once: turning it off in Settings later is not undone by the next start.
  await expect(startWantedPush()).resolves.toBe(false);
  expect(subscribe).toHaveBeenCalledTimes(1);
});

it("a no stays a no", async () => {
  browser("default");
  requestPermission.mockResolvedValue("denied");
  await askForReminders();
  await expect(startWantedPush()).resolves.toBe(false);
  expect(subscribe).not.toHaveBeenCalled();
});

it("does not ask where a push cannot arrive or the answer was no", async () => {
  browser("denied");
  await askForReminders();
  browser("default", { push: false });
  await askForReminders();
  browser("default");
  userAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari");
  await askForReminders();
  expect(requestPermission).not.toHaveBeenCalled();
});

it("tries again at the next start when the server did not answer", async () => {
  browser("granted");
  await askForReminders();
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await expect(startWantedPush()).resolves.toBe(false);
  await expect(startWantedPush()).resolves.toBe(true);
});
