import { NextRequest, NextResponse } from "next/server";

import { processWebhook } from "@/services/channels";
import { getTelegramAdapter } from "@/services/channels/telegram/config";

import { telegramBotEnabled } from "@/lib/feature-flags";

/**
 * POST /api/channels/telegram/webhook. Public on purpose: Telegram has no
 * session. The request is trusted only when it carries the configured
 * `X-Telegram-Bot-Api-Secret-Token`; without the bot secrets the route answers
 * 404 and does nothing. With the `telegram_bot` kill switch off it answers 200
 * and ignores the update, so Telegram does not queue redeliveries.
 */
export async function POST(request: NextRequest) {
  const adapter = getTelegramAdapter();
  if (!adapter) return new NextResponse("Not found", { status: 404 });
  // A forged request still gets its 401 from the pipeline below.
  if (adapter.verify(request) && !(await telegramBotEnabled())) {
    return NextResponse.json({ ok: true, ignored: true });
  }
  const { status, body } = await processWebhook(adapter, request);
  return NextResponse.json(body, { status });
}
