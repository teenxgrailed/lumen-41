"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { newDate } from "@/lib/date-utils";
import { logger } from "@/lib/logger";
import { ApiError, sendJson } from "@/lib/needt3/hooks/core";
import { notify } from "@/lib/notifications";

import { type LinkCode, msLeft } from "./telegram";

const LOG_SOURCE = "useTelegramLink";

/** How often the card asks whether the chat has been linked, while a code shows. */
export const POLL_MS = 3000;

const now = () => newDate().getTime();
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code.replace(/\s+/g, ""));
    notify.success("Code copied");
  } catch {
    notify.error("Could not copy");
  }
}

/**
 * The link flow shared by the desktop card and the phone row: make a 6-digit
 * code, tick its clock, ask every three seconds whether the bot has seen it,
 * fold back when the chat is linked, and unlink.
 */
export function useTelegramLink({
  linked,
  onChanged,
}: {
  linked: boolean;
  onChanged: () => Promise<unknown> | void;
}) {
  const [code, setCode] = useState<LinkCode | null>(null);
  const [busy, setBusy] = useState<"code" | "unlink" | null>(null);
  const [tick, setTick] = useState(now);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const left = code ? msLeft(code.expiresAt, tick) : 0;
  const expired = !!code && left <= 0;
  const showing = !!code && !linked;

  // The clock under the code.
  useEffect(() => {
    if (!code || expired) return undefined;
    const id = window.setInterval(() => setTick(now()), 1000);
    return () => window.clearInterval(id);
  }, [code, expired]);

  // Has the bot seen the code? Stops with the code, on expiry and on unmount.
  useEffect(() => {
    if (!code || expired) return undefined;
    const id = window.setInterval(() => void onChanged(), POLL_MS);
    return () => window.clearInterval(id);
  }, [code, expired, onChanged]);

  // The chat got linked while a code was up: back to the quiet state.
  useEffect(() => {
    if (!linked || !code) return;
    setCode(null);
    notify.success("Telegram connected");
  }, [linked, code]);

  const makeCode = useCallback(async () => {
    setBusy("code");
    try {
      const r = await sendJson<LinkCode>("/api/channels/link-code", "POST", {
        channel: "telegram",
      });
      if (!alive.current) return;
      setTick(now());
      setCode(r);
    } catch (error) {
      void logger.error("link code failed", { error: why(error) }, LOG_SOURCE);
      if (alive.current)
        notify.error(
          error instanceof ApiError && error.status === 429
            ? "Too many codes. Wait a minute and try again."
            : "Couldn't make a code. Try again."
        );
    } finally {
      if (alive.current) setBusy(null);
    }
  }, []);

  const unlink = useCallback(async () => {
    setBusy("unlink");
    try {
      await sendJson("/api/channels/telegram", "DELETE");
      await onChanged();
      notify.success("Telegram disconnected");
      return true;
    } catch (error) {
      void logger.error("unlink failed", { error: why(error) }, LOG_SOURCE);
      notify.error("Couldn't disconnect Telegram. Try again.");
      return false;
    } finally {
      if (alive.current) setBusy(null);
    }
  }, [onChanged]);

  return { code, setCode, busy, left, expired, showing, makeCode, unlink };
}
