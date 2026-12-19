import { TELEGRAM_WEBAPP_PATH } from "@/lib/auth/telegram-webapp-shape";
import { logger } from "@/lib/logger";

import { type TelegramClient, createTelegramClient } from "./client";
import { telegramConfig } from "./config";

const LOG_SOURCE = "telegram-register";

/** The path Telegram posts updates to, under the app's public URL. */
export const TELEGRAM_WEBHOOK_PATH = "/api/channels/telegram/webhook";

/** The menu Telegram shows. Same list as docs/channels/VOICE.md and BotFather. */
export const TELEGRAM_COMMANDS = [
  { command: "today", description: "Today's plan" },
  { command: "tasks", description: "Next open tasks" },
  { command: "add", description: "Add a task" },
  { command: "settings", description: "Morning time, evening review, pause" },
  { command: "link", description: "Link with the 6 digits from Needt" },
  { command: "stop", description: "Unlink this chat" },
];

/** The label of the menu button that opens Needt inside Telegram. */
export const TELEGRAM_MENU_TEXT = "Needt";

/** The webhook URL for a public app URL, or null when it is not https. */
export function telegramWebhookUrl(appUrl: string | undefined): string | null {
  if (!appUrl) return null;
  try {
    const url = new URL(TELEGRAM_WEBHOOK_PATH, appUrl);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Registers the webhook (with the secret token), the command menu and the
 * menu button that opens the app. Runs at
 * worker start; both calls are idempotent on Telegram's side, so every deploy
 * repeats them. A no-op without the bot secrets or an https URL. The URL is
 * `TELEGRAM_WEBHOOK_URL` when set, else derived from NEXTAUTH_URL only when
 * NODE_ENV is production: a dev machine with a copied token must never move
 * the bot to itself. Never throws, never logs the token or an error message.
 */
export async function registerTelegramBot(
  env: NodeJS.ProcessEnv = process.env,
  clientFor: (token: string) => TelegramClient = createTelegramClient
): Promise<"registered" | "skipped" | "failed"> {
  const config = telegramConfig(env);
  const explicit = env.TELEGRAM_WEBHOOK_URL?.trim();
  const url = explicit
    ? telegramWebhookUrl(explicit)
    : env.NODE_ENV === "production"
      ? telegramWebhookUrl(env.NEXTAUTH_URL)
      : null;
  if (!config || !url) return "skipped";
  const client = clientFor(config.token);
  try {
    await client.setWebhook(url, config.secret);
    await client.setMyCommands(TELEGRAM_COMMANDS);
    // The app itself, one tap away in every chat with the bot.
    await client.setMenuWebApp(
      TELEGRAM_MENU_TEXT,
      new URL(TELEGRAM_WEBAPP_PATH, url).toString()
    );
    logger.info("Telegram webhook registered", { url }, LOG_SOURCE);
    return "registered";
  } catch (error) {
    logger.warn(
      "Telegram webhook registration failed",
      {
        errorName: error instanceof Error ? error.name : "unknown",
        code: String((error as { code?: unknown } | null)?.code ?? ""),
      },
      LOG_SOURCE
    );
    return "failed";
  }
}
