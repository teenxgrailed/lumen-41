"use client";

import { useEffect, useState } from "react";

import { WifiOff } from "lucide-react";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { useAppSession } from "@/components/providers/app-session-context";

import { notify } from "@/lib/notifications";
import {
  NEW_VERSION_EVENT,
  isDifferentBuild,
  workerBuild,
} from "@/lib/pwa/build-version";
import {
  clearIfSignedOut,
  clearNeedtOfflineData,
  setNeedtOfflineScope,
} from "@/lib/pwa/offline-client";

type QueueState =
  | "idle"
  | "pending"
  | "syncing"
  | "retry"
  | "conflict"
  | "sign_in_required"
  | "forbidden"
  | "rejected";

const RESEND_MS = 30_000;

export function PWARegister() {
  const { data: session, status } = useAppSession();
  const { activeWorkspace } = useWorkspace();
  const [isOffline, setIsOffline] = useState(false);
  const [queueState, setQueueState] = useState<QueueState>("idle");
  const [queueCount, setQueueCount] = useState(0);

  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      Boolean(
        (window.navigator as Navigator & { standalone?: boolean }).standalone
      );
    document.documentElement.dataset.displayMode = standalone
      ? "standalone"
      : "browser";

    if (typeof navigator !== "undefined" && navigator.serviceWorker) {
      if (
        process.env.NODE_ENV === "development" &&
        process.env.NEXT_PUBLIC_PWA_IN_DEV !== "1"
      ) {
        // A production service worker caching dev chunks leaves localhost on a
        // stale client bundle after HMR/reload and can manufacture hydration
        // mismatches that do not exist in the current source.
        void navigator.serviceWorker
          .getRegistrations()
          .then((registrations) =>
            Promise.all(
              registrations.map((registration) => registration.unregister())
            )
          )
          .catch(() => undefined);
      } else {
        // The build SHA in the URL makes every deploy a new worker (and a new
        // static cache), even if sw.js itself did not change.
        const build = process.env.NEXT_PUBLIC_NEEDT_BUILD_SHA || "dev";
        void navigator.serviceWorker
          .register(`/sw.js?v=${encodeURIComponent(build)}`, {
            updateViaCache: "none",
          })
          .then(async (registration) => {
            await registration.update();
            window.dispatchEvent(new Event("needt-service-worker-ready"));
          })
          .catch(() => undefined);
      }
    }

    // A new worker takes over (skipWaiting + claim): the open page is from the
    // build before it. Hidden tabs reload at once; a visible one is asked.
    const hadController = Boolean(navigator.serviceWorker?.controller);
    const onControllerChange = () => {
      if (!hadController) return;
      // The same build taking over (first claim, a restarted worker) is not a
      // new version. Only a worker for a different build asks for the reload,
      // and the page reloads it at a safe moment (lib/pwa/safe-reload.ts).
      const next = workerBuild(navigator.serviceWorker?.controller?.scriptURL);
      if (!isDifferentBuild(next, process.env.NEXT_PUBLIC_NEEDT_BUILD_SHA))
        return;
      window.dispatchEvent(new Event(NEW_VERSION_EVENT));
    };
    navigator.serviceWorker?.addEventListener(
      "controllerchange",
      onControllerChange
    );

    const updateOnline = () => {
      if (typeof navigator === "undefined") return;
      const offline = !navigator.onLine;
      setIsOffline(offline);
      if (!offline && navigator.serviceWorker) {
        navigator.serviceWorker.controller?.postMessage({
          type: "NEEDT_SYNC_NOW",
        });
      }
    };
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);

    return () => {
      navigator.serviceWorker?.removeEventListener(
        "controllerchange",
        onControllerChange
      );
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.serviceWorker) {
      return;
    }
    const handleWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type !== "NEEDT_OFFLINE_STATE") return;
      setQueueState(event.data.state || "idle");
      setQueueCount(Number(event.data.count) || 0);
      // The server will not take these. Say so once, where it can be seen,
      // then let go of them; a hidden tab asks again when it is shown.
      const refused = (event.data.refused ?? []) as string[];
      const seen =
        document.visibilityState !== "hidden" &&
        document.querySelector(".needt-v3");
      if (!refused.length || !seen) return;
      const names = [...new Set(refused)].filter(Boolean);
      notify.warning(
        names.length === 1
          ? `Your offline change to “${names[0]}” was not saved`
          : "Some changes made offline were not saved",
        {
          description:
            names.length > 1
              ? `Check ${names.map((name) => `“${name}”`).join(", ")}.`
              : "Check the task, and make the change again if you still need it.",
          dedupeKey: "offline-refused",
          duration: 20_000,
        }
      );
      navigator.serviceWorker.controller?.postMessage({
        type: "NEEDT_DROP_REFUSED",
      });
    };
    const ask = () => {
      if (document.visibilityState === "hidden") return;
      navigator.serviceWorker.controller?.postMessage({
        type: "NEEDT_OFFLINE_STATE_REQUEST",
      });
    };
    navigator.serviceWorker.addEventListener("message", handleWorkerMessage);
    document.addEventListener("visibilitychange", ask);
    return () => {
      navigator.serviceWorker.removeEventListener(
        "message",
        handleWorkerMessage
      );
      document.removeEventListener("visibilitychange", ask);
    };
  }, []);

  // A busy server, or Wi-Fi with no internet behind it, fires no "online"
  // event afterwards: what is waiting is sent again while the page is open.
  useEffect(() => {
    if (isOffline || (queueState !== "retry" && queueState !== "pending"))
      return;
    const timer = window.setTimeout(() => {
      navigator.serviceWorker?.controller?.postMessage({
        type: "NEEDT_SYNC_NOW",
      });
    }, RESEND_MS);
    return () => window.clearTimeout(timer);
  }, [isOffline, queueState, queueCount]);

  useEffect(() => {
    const userId = session?.user?.id;
    if (status === "unauthenticated" || !userId) {
      /* A session check that could not reach the server looks the same as a
         signed-out one, and the browser says "online" on a train's Wi-Fi with
         no internet behind it. Clearing then would throw away changes saved on
         this device, so only the server's own "nobody is signed in" clears. */
      if (status !== "unauthenticated") return;
      const retryCleanup = () => {
        void clearIfSignedOut();
      };
      if (navigator.onLine) retryCleanup();
      window.addEventListener("online", retryCleanup, { once: true });
      return () => window.removeEventListener("online", retryCleanup);
    }

    // WKWebView (the iOS and Mac apps) has `serviceWorker` in navigator but
    // leaves it undefined outside app-bound domains.
    if (!navigator.serviceWorker) return;
    let cancelled = false;
    const configureScope = async () => {
      try {
        const previousUserId = localStorage.getItem("needt-offline-user-id");
        if (previousUserId && previousUserId !== userId) {
          await clearNeedtOfflineData();
        }
        localStorage.setItem("needt-offline-user-id", userId);
        const workspaceId = activeWorkspace?.workspace.id;
        if (!workspaceId || cancelled) return;
        await setNeedtOfflineScope({ userId, workspaceId });
        navigator.serviceWorker.controller?.postMessage({
          type: "NEEDT_OFFLINE_STATE_REQUEST",
        });
      } catch {
        // Offline storage stays disabled until identity and workspace are known.
      }
    };
    void configureScope();
    window.addEventListener("needt-service-worker-ready", configureScope);
    navigator.serviceWorker.addEventListener(
      "controllerchange",
      configureScope
    );
    return () => {
      cancelled = true;
      window.removeEventListener("needt-service-worker-ready", configureScope);
      navigator.serviceWorker.removeEventListener(
        "controllerchange",
        configureScope
      );
    };
  }, [activeWorkspace?.workspace.id, session?.user?.id, status]);

  if (!isOffline && queueState === "idle") return null;
  // Inside the app its own line says "offline" and counts what waits. This one
  // would lie over the Undo of a change just made, and over the phone's bar.
  if (isOffline && document.querySelector(".needt-v3")) return null;

  const message = isOffline
    ? queueCount > 0
      ? `${queueCount} change${queueCount === 1 ? "" : "s"} saved locally.`
      : "Offline. Reconnect to sync changes."
    : queueState === "syncing" || queueState === "pending"
      ? `Syncing ${queueCount} saved change${queueCount === 1 ? "" : "s"}…`
      : queueState === "conflict"
        ? "A saved change conflicts with newer data. Review it before retrying."
        : queueState === "sign_in_required" || queueState === "forbidden"
          ? "Sign in again to sync saved changes."
          : queueState === "rejected"
            ? "A saved change needs attention before it can sync."
            : "Saved changes will retry automatically.";

  return (
    <div className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs shadow-lg">
      <WifiOff className="h-4 w-4 text-[var(--color-warning)]" />
      {message}
    </div>
  );
}
