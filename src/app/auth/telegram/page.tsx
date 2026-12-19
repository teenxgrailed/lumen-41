import { TelegramSignIn } from "@/components/needt3/auth/TelegramSignIn";

export const dynamic = "force-dynamic";

export const metadata = { title: "Needt", referrer: "no-referrer" };

/** Opened by the bot's menu button inside Telegram; initData rides in the fragment. */
export default function TelegramSignInPage() {
  return <TelegramSignIn />;
}
