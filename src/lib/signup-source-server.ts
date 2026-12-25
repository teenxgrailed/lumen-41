/**
 * Stores where a new account came from (`SignupSource`, flag `signup_source`,
 * off by default). Campaign labels and a referring host name only: never an
 * address, a full URL, `utm_term` (it can hold a search phrase) or anything a
 * person typed. Never fails a sign-up.
 *
 * - Declined analytics: nothing is stored.
 * - Accepted: the first arrival kept in the `needt_utm` cookie, else what the
 *   sign-up request carried.
 * - No choice: only what the sign-up request itself carried, and nothing when
 *   the browser sends Do Not Track or Global Privacy Control.
 */
import { cookies, headers } from "next/headers";

import {
  type Arrival,
  arrivalFromCookieHeader,
  arrivalFromSearch,
} from "@/lib/attribution";
import { parseConsent } from "@/lib/cookie-consent";
import { isFeatureEnabledForEveryone } from "@/lib/feature-flags";
import { SIGNUP_SOURCE } from "@/lib/feature-flags-keys";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

const LOG_SOURCE = "SignupSource";
const MAX_CARRIED_LENGTH = 800;

export interface SignupSourceRow {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  referrerHost: string | null;
}

export function signupSourceRow(arrival: Arrival): SignupSourceRow | null {
  const row: SignupSourceRow = {
    source: arrival.utm_source ?? null,
    medium: arrival.utm_medium ?? null,
    campaign: arrival.utm_campaign ?? null,
    content: arrival.utm_content ?? null,
    referrerHost: arrival.ref_host ?? null,
  };
  return Object.values(row).some(Boolean) ? row : null;
}

/** What may be stored for this request. `header` reads a request header. */
export function signupSourceFrom(
  header: (name: string) => string | null,
  carried?: unknown
): SignupSourceRow | null {
  const cookieHeader = header("cookie") ?? "";
  const consent = parseConsent(cookieHeader);
  if (consent === "declined") return null;
  if (
    consent !== "accepted" &&
    (header("sec-gpc") === "1" || header("dnt") === "1")
  ) {
    return null;
  }
  const kept =
    consent === "accepted"
      ? signupSourceRow(arrivalFromCookieHeader(cookieHeader))
      : null;
  if (kept) return kept;
  return typeof carried === "string" && carried.length <= MAX_CARRIED_LENGTH
    ? signupSourceRow(arrivalFromSearch(carried))
    : null;
}

/** `signupSourceFrom` for the request being served; null outside one. */
export async function requestSignupSource(
  carried?: unknown
): Promise<SignupSourceRow | null> {
  try {
    const [jar, list] = await Promise.all([cookies(), headers()]);
    const cookieHeader = jar
      .getAll()
      .map((c) => `${c.name}=${encodeURIComponent(c.value)}`)
      .join("; ");
    return signupSourceFrom(
      (name) => (name === "cookie" ? cookieHeader : list.get(name)),
      carried
    );
  } catch {
    return null;
  }
}

/** Call where the account row is created, so it is written once. */
export async function recordSignupSource(
  userId: string,
  row: SignupSourceRow | null
): Promise<void> {
  if (!row) return;
  try {
    if (!(await isFeatureEnabledForEveryone(SIGNUP_SOURCE))) return;
    await prisma.signupSource.create({ data: { userId, ...row } });
  } catch (error) {
    logger.warn(
      "Could not store the sign-up source",
      { error: error instanceof Error ? error.message : "Unknown error" },
      LOG_SOURCE
    );
  }
}
