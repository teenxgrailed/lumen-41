"use client";

import { useEffect } from "react";

import { useRouter } from "next/navigation";

import { isDesktopApp } from "@/lib/desktop";
import { isIosApp, onNativePushTap } from "@/lib/native";
import {
  resumeWebPush,
  retryPendingNativeRelease,
  startWantedPush,
  syncNativePushToken,
} from "@/lib/needt3/hooks/push";

/**
 * The iOS app's push plumbing for the signed-in shell: a tapped notification
 * opens the path it carries, and at start a release left over from a failed
 * sign-out is retried, then the device token is saved again (Apple can change
 * it, and the server forgets tokens not refreshed in 30 days). In a browser
 * that already gets pushes, its subscription is saved again; one that was told
 * yes in the setup gets its first one. Renders nothing.
 */
export function NativePushHost() {
  const router = useRouter();

  useEffect(() => onNativePushTap((path) => router.push(path)), [router]);

  useEffect(() => {
    void retryPendingNativeRelease()
      .then(() => syncNativePushToken())
      .catch(() => undefined);
    if (!isIosApp() && !isDesktopApp())
      void startWantedPush().then((started) => {
        if (!started) void resumeWebPush();
      });
  }, []);

  return null;
}
