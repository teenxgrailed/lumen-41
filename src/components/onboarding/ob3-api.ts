import {
  SIGNUPS_CLOSED_CODE,
  signupsClosedMessage,
} from "@/lib/auth/signups-copy";
import { isStoreDistribution } from "@/lib/native";
import { NO_TRIAL_DATA, type ProTrial } from "@/lib/needt3/charge-words";
import { type ApiBilling, planKind } from "@/lib/needt3/hooks/plan";
import { browserLocale } from "@/lib/needt3/locale-defaults";
import { showsStudentPrices } from "@/lib/needt3/student-prices";
import type { OnboardingAnswers } from "@/lib/onboarding/answers";
import type { WeekPlan } from "@/lib/onboarding/plan";
import type { CommitResult } from "@/lib/onboarding/server";

/* The onboarding talks to the same public API anyone can call. Nothing the
   screens know is kept anywhere an API client cannot reach. */

export const browserZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

async function json<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = new Error(
      typeof body.error === "string"
        ? body.error
        : `Request failed (${res.status})`
    ) as Error & { status?: number; code?: string };
    err.status = res.status;
    err.code = typeof body.code === "string" ? body.code : undefined;
    throw err;
  }
  return body as T;
}

export const NO_NETWORK_MESSAGE =
  "No connection. Check your network and try again.";

/** fetch, with words a person can use when the network is gone. */
async function send(url: string, init?: RequestInit) {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error(NO_NETWORK_MESSAGE);
  }
}

const post = (url: string, body: unknown) =>
  send(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

export async function fetchPlan(
  answers: OnboardingAnswers,
  seed: number
): Promise<WeekPlan> {
  const res = await post("/api/onboarding/plan", {
    answers,
    seed,
    timeZone: browserZone(),
  });
  return (await json<{ plan: WeekPlan }>(res)).plan;
}

/** What this account saved itself, on the gift step. */
export async function fetchSavedAnswers(): Promise<OnboardingAnswers | null> {
  const res = await fetch("/api/onboarding/answers");
  return (await json<{ answers: OnboardingAnswers | null }>(res)).answers;
}

export async function saveAnswersRemote(answers: OnboardingAnswers) {
  const res = await fetch("/api/onboarding/answers", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answers, timeZone: browserZone() }),
  });
  await json(res);
}

export async function commitWeek(
  answers: OnboardingAnswers,
  { early = false }: { early?: boolean } = {}
) {
  const res = await post("/api/onboarding/commit", {
    answers,
    timeZone: browserZone(),
    ...(early ? { early } : {}),
  });
  /* offerAi: "Connect your AI" follows, before the calendar opens. */
  return json<CommitResult & { offerAi?: boolean }>(res);
}

export async function startGift(): Promise<
  { started: true; endsAt: string } | { started: false; used: boolean }
> {
  const res = await post("/api/billing/trial", {});
  if (res.ok) {
    const b = (await res.json()) as { trialEndsAt: string };
    return { started: true, endsAt: b.trialEndsAt };
  }
  const b = (await res.json().catch(() => ({}))) as { code?: string };
  return { started: false, used: b.code === "TRIAL_USED" };
}

export interface CheckoutState {
  available: boolean;
  /** Creem's trial on Pro, in days; 0 = charged at checkout, null = unknown. */
  trialDays: ProTrial;
  /** Flag `onboarding_free_exit`: the free way on is a full button. */
  freeExit?: boolean;
}

export async function checkoutState(): Promise<CheckoutState> {
  const closed = {
    available: false,
    trialDays: NO_TRIAL_DATA,
  };
  try {
    const res = await fetch("/api/billing/checkout");
    if (!res.ok) return closed;
    const body = (await res.json()) as Partial<CheckoutState>;
    return {
      available: Boolean(body.available),
      trialDays: body.trialDays ?? closed.trialDays,
      ...(body.freeExit ? { freeExit: true } : {}),
    };
  } catch {
    return closed;
  }
}

/** What the account already has: its gift, and whether Pro is student-priced. */
export interface AccountFacts {
  student: boolean;
  gift: { state: "on" | "used" | "none"; endsAt: string | null };
}

export async function accountFacts(): Promise<AccountFacts | null> {
  try {
    const res = await fetch("/api/billing");
    if (!res.ok) return null;
    const b = (await res.json()) as ApiBilling;
    const ends = b.trialEndsAt ? String(b.trialEndsAt) : null;
    return {
      student: showsStudentPrices({ ...b, kind: planKind(b) }),
      gift: {
        state: b.isTrial ? "on" : ends ? "used" : "none",
        endsAt: ends,
      },
    };
  } catch {
    return null;
  }
}

export async function startCheckout(
  plan: "pro" | "lifetime",
  interval: "month" | "year",
  withdrawalWaiver: true
): Promise<string> {
  const res = await post("/api/billing/checkout", {
    plan,
    withdrawalWaiver,
    from: "onboarding",
    ...(plan === "pro" ? { interval } : {}),
  });
  return (await json<{ url: string }>(res)).url;
}

/** Throws when there was no answer: that is not "no way to sign in". */
export async function signInProviders(): Promise<string[]> {
  const res = await send("/api/auth/providers");
  return Object.keys(await json<Record<string, unknown>>(res));
}

/** Throws when there was no answer: that is not "sign-up is closed". */
export async function publicSignupOpen(): Promise<boolean> {
  const res = await send("/api/auth/public-signup");
  return Boolean((await json<{ enabled?: boolean }>(res)).enabled);
}

export async function registerEmail(
  email: string,
  password: string,
  name: string,
  ageConfirmed: boolean
) {
  // The account starts in the browser's zone, week and clock, not UTC.
  const res = await post("/api/auth/register", {
    email,
    password,
    ageConfirmed,
    ...(name ? { name } : {}),
    ...browserLocale(),
  });
  try {
    await json(res);
  } catch (e) {
    /* The server words a closed registration for the website; a store build
       names no website. */
    const code = (e as { code?: string } | null)?.code;
    if (code === SIGNUPS_CLOSED_CODE && isStoreDistribution())
      throw Object.assign(new Error(signupsClosedMessage(true)), {
        status: (e as { status?: number }).status,
        code,
      });
    throw e;
  }
}

/**
 * Leaves the signed cookie that lets a first OAuth sign-in create an account
 * (api/auth/age-confirm). Call it only after the box is ticked.
 */
export async function confirmAge() {
  const res = await post("/api/auth/age-confirm", { confirmed: true });
  await json(res);
}

export async function emailVerified(): Promise<boolean> {
  try {
    const res = await fetch("/api/auth/email-verification/status");
    if (!res.ok) return false;
    return Boolean(((await res.json()) as { verified?: boolean }).verified);
  } catch {
    return false;
  }
}

export async function resendVerification() {
  const res = await post("/api/auth/email-verification/request", {});
  await json(res);
}
