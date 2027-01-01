import { signOut } from "next-auth/react";

import { notify } from "@/lib/notifications";
import {
  canReachNeedt,
  prepareNeedtSignOut,
  sendSavedChanges,
} from "@/lib/pwa/offline-client";

import { endNeedtSession, signOutOfNeedt } from "../client-sign-out";

/*
 * Signing out clears the device, so it must not start what it cannot finish,
 * nor throw away changes the person does not know about.
 */
jest.mock("next-auth/react", () => ({ signOut: jest.fn() }));
jest.mock("@/lib/needt3/hooks/push", () => ({
  releaseNativePushToken: jest.fn(),
}));
jest.mock("@/lib/notifications", () => ({
  notify: { error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/lib/pwa/offline-client", () => ({
  canReachNeedt: jest.fn(),
  prepareNeedtSignOut: jest.fn(),
  sendSavedChanges: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(canReachNeedt).mockResolvedValue(true);
  jest.mocked(sendSavedChanges).mockResolvedValue(true);
});

it("clears the device, then ends the session", async () => {
  await signOutOfNeedt();
  expect(prepareNeedtSignOut).toHaveBeenCalledTimes(1);
  expect(signOut).toHaveBeenCalledWith({ callbackUrl: "/auth/signin" });
});

it("clears nothing when the server cannot be reached, and says so", async () => {
  jest.mocked(canReachNeedt).mockResolvedValue(false);
  await signOutOfNeedt();
  await expect(endNeedtSession()).rejects.toThrow();
  expect(prepareNeedtSignOut).not.toHaveBeenCalled();
  expect(signOut).not.toHaveBeenCalled();
  expect(notify.error).toHaveBeenCalledTimes(1);
});

it("asks before it loses changes that could not be sent", async () => {
  jest.mocked(sendSavedChanges).mockResolvedValue(false);
  await signOutOfNeedt("/start");
  expect(prepareNeedtSignOut).not.toHaveBeenCalled();
  const options = jest.mocked(notify.warning).mock.calls[0][1]!;
  options.action!.onClick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(prepareNeedtSignOut).toHaveBeenCalledTimes(1);
  expect(signOut).toHaveBeenCalledWith({ callbackUrl: "/start" });
});

it("says whether it went on to sign out", async () => {
  await expect(signOutOfNeedt()).resolves.toBe(true);
  jest.mocked(sendSavedChanges).mockResolvedValue(false);
  await expect(signOutOfNeedt()).resolves.toBe(false);
  jest.mocked(canReachNeedt).mockResolvedValue(false);
  await expect(signOutOfNeedt()).resolves.toBe(false);
});
