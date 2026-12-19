/* Shared by the Telegram sign-in page and its route; no Node imports, so the
   page can use it. */

/** The header the sign-in page sends; a cross-site form cannot set it. */
export const TELEGRAM_WEBAPP_HEADER = "x-needt-telegram-webapp";

/** The page the bot's menu button opens. */
export const TELEGRAM_WEBAPP_PATH = "/auth/telegram";

/** The initData string from the address fragment Telegram opens the page with. */
export function initDataFromFragment(hash: string): string | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const value = params.get("tgWebAppData");
  return value && value.length > 0 ? value : null;
}
