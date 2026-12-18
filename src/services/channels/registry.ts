import { telegramBotEnabled } from "@/lib/feature-flags";

import { getTelegramAdapter, telegramConfigured } from "./telegram/config";
import type { ChannelAdapter } from "./types";

/** The channels a person can link. Add a messenger here. */
export const CHANNELS = ["telegram"] as const;
export type ChannelName = (typeof CHANNELS)[number];

export function isChannelName(value: string): value is ChannelName {
  return (CHANNELS as readonly string[]).includes(value);
}

/** True when the server has what the channel needs (secrets set). */
export function channelConfigured(channel: ChannelName): boolean {
  return channel === "telegram" ? telegramConfigured() : false;
}

/** Adapters that are ready to use: a channel without its secrets is absent. */
export function configuredAdapters(): ChannelAdapter[] {
  const telegram = getTelegramAdapter();
  return telegram ? [telegram] : [];
}

/**
 * True when the channel is configured and its kill switch is on. Routes and
 * the daily messages check this; with it false the channel stays inert.
 */
export async function channelEnabled(channel: ChannelName): Promise<boolean> {
  if (!channelConfigured(channel)) return false;
  return channel === "telegram" ? telegramBotEnabled() : false;
}

/** Adapters that are configured and switched on. */
export async function enabledAdapters(): Promise<ChannelAdapter[]> {
  const adapters = configuredAdapters();
  if (adapters.length === 0) return [];
  const on = await Promise.all(
    adapters.map((adapter) =>
      isChannelName(adapter.channel) ? channelEnabled(adapter.channel) : false
    )
  );
  return adapters.filter((_, index) => on[index]);
}
