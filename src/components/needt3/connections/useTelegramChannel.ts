"use client";

import { useQuery } from "@tanstack/react-query";

import { fetchJson } from "@/lib/needt3/hooks/core";
import { qk } from "@/lib/needt3/query-keys";

import type { ChannelStatus } from "./telegram";

export const telegramKey = () =>
  [...qk.connections(), "channel", "telegram"] as const;

/**
 * Whether the server has a Telegram bot and whether this person has linked a
 * chat (`GET /api/channels`). `null` data means the row is not drawn: the
 * server does not list Telegram, or the call failed.
 */
export function useTelegramChannel() {
  return useQuery({
    queryKey: telegramKey(),
    queryFn: async (): Promise<ChannelStatus | null> => {
      const r = await fetchJson<{ channels?: ChannelStatus[] }>(
        "/api/channels"
      );
      return r?.channels?.find((c) => c.channel === "telegram") ?? null;
    },
    retry: false,
    staleTime: 30_000,
  });
}
