import { getCreemProductId } from "@/lib/creem/config";
import { logger } from "@/lib/logger";

const LOG_SOURCE = "CreemProductTrial";
const KEEP_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 4_000;

/**
 * Days of free trial Creem gives a product before the first charge: 0 when it
 * charges at checkout, null when that could not be read or the trial is a paid
 * one (`trial_price`), since "nothing today" would be false. The trial is a
 * setting on the Creem product (`trial_period_days`), not something checkout
 * sends, so the screen that says what is charged today has to ask. The pinned
 * SDK drops the fields, hence the plain request.
 */
export type TrialDays = number | null;

const kept = new Map<string, { at: number; days: number }>();

async function productTrialDays(productId: string): Promise<TrialDays> {
  const apiKey = process.env.CREEM_API_KEY?.trim();
  if (!apiKey) return null;
  const hit = kept.get(productId);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.days;

  const base =
    process.env.CREEM_API_URL?.trim() ||
    (process.env.NODE_ENV === "production"
      ? "https://api.creem.io"
      : "https://test-api.creem.io");
  try {
    const url = new URL(`/v1/products/${encodeURIComponent(productId)}`, base);
    const res = await fetch(url, {
      headers: { "x-api-key": apiKey },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Creem answered ${res.status}`);
    const body = (await res.json()) as {
      id?: unknown;
      trial_period_days?: unknown;
      trial_price?: unknown;
    };
    if (body.id !== productId) throw new Error("Creem sent another product");
    const raw = body.trial_period_days;
    const days = typeof raw === "number" && raw > 0 ? Math.floor(raw) : 0;
    if (days > 0 && Number(body.trial_price) > 0) return null;
    kept.set(productId, { at: Date.now(), days });
    return days;
  } catch (error) {
    logger.warn(
      "Could not read the product's trial",
      { error: error instanceof Error ? error.message : String(error) },
      LOG_SOURCE
    );
    return null;
  }
}

/** The trial on Pro monthly and Pro yearly, as Creem has them set now. */
export async function proTrialDays(): Promise<{
  month: TrialDays;
  year: TrialDays;
}> {
  const read = async (interval: "month" | "year") => {
    const id = getCreemProductId({ plan: "pro", interval });
    return id ? productTrialDays(id) : null;
  };
  const [month, year] = await Promise.all([read("month"), read("year")]);
  return { month, year };
}
