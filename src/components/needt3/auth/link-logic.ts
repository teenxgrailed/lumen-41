/* The two screens a link in a Needt mail opens: "Set a new password"
   (/auth/reset-password?token=…) and "Confirm your email"
   (/auth/confirm-email?email=…&token=…). Pure decisions only, so both faces
   (desktop, phone) and the tests read the same rules. */
import { safeCallbackPath } from "@/lib/auth/callback-url";
import { waitsForOnboarding } from "@/lib/auth/post-auth-path";
import { START_PATH } from "@/lib/onboarding/paths";

import { MIN_PASSWORD } from "./auth-logic";

export type NewPasswordProblem = null | "short";

/** What is wrong with a new password, judged the way the server judges it. */
export function newPasswordProblem(pass: string): NewPasswordProblem {
  if (pass.length < MIN_PASSWORD) return "short";
  return null;
}

export const NEW_PASSWORD_HINT = "At least 8 characters.";

export function newPasswordText(problem: NewPasswordProblem): string {
  if (problem === "short") return "Use at least 8 characters.";
  return NEW_PASSWORD_HINT;
}

/** Where "Set a new password" is. `set` is the form. */
export type ResetStep = "set" | "saved" | "invalid";

/** What a reset answer means. 400 is the only answer for a bad token. */
export type ResetOutcome = "saved" | "invalid" | "limited" | "error";

export function resetOutcome(status: number): ResetOutcome {
  if (status >= 200 && status < 300) return "saved";
  if (status === 400) return "invalid";
  if (status === 429) return "limited";
  return "error";
}

/** Where "Confirm your email" is. `ready` waits for the press: a mail
    scanner opening the link must not spend the token. */
export type ConfirmStep =
  | "ready"
  | "confirming"
  | "password"
  | "signin"
  | "otheraccount"
  | "confirmed"
  | "expired"
  | "invalid"
  | "error";

/** What POST /api/auth/email-verification/confirm said. */
export function confirmOutcome(
  ok: boolean,
  status: unknown
): Extract<
  ConfirmStep,
  | "confirmed"
  | "password"
  | "signin"
  | "otheraccount"
  | "expired"
  | "invalid"
  | "error"
> {
  /* "Add your email" links only work signed in as the account that asked;
     the link is not spent without that session. */
  if (status === "signin_required") return "signin";
  /* Signed in as another account than the one the link is for. */
  if (status === "other_account") return "otheraccount";
  if (ok && status === "verified") return "confirmed";
  /* Not the browser that signed up: the server wants a new password first and
     has not spent the link. */
  if (ok && status === "password_required") return "password";
  if (status === "expired") return "expired";
  if (status === "error") return "error";
  return "invalid";
}

/** Where a confirmed address goes next: Settings says it, once. */
export const CONFIRMED_NEXT = "/settings?emailVerification=verified";

/**
 * Where "Continue to Needt" goes: the deep link sign-up interrupted (a buy
 * link, say) when one was remembered; else the onboarding screen the server
 * named (`next`, somebody still inside /start); else Settings. A remembered
 * Settings link still carries the "Email confirmed" notice. A screen that
 * waits for onboarding (Connections, Agents) comes after `next`.
 */
export function confirmedNext(
  remembered: string | null,
  next?: unknown
): string {
  const inOnboarding = typeof next === "string" && next.startsWith(START_PATH);
  if (!remembered || (inOnboarding && waitsForOnboarding(remembered))) {
    const path = safeCallbackPath(typeof next === "string" ? next : null);
    return path === safeCallbackPath(null) ? CONFIRMED_NEXT : path;
  }
  if (!remembered.startsWith("/settings")) return remembered;
  const url = new URL(remembered, "https://needt.invalid");
  url.searchParams.set("emailVerification", "verified");
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The resend answer: the server says the same whether or not the address
    has an account, so "sent" is all it can mean. */
export type ResendOutcome = "sent" | "limited" | "error";

export function resendOutcome(status: number): ResendOutcome {
  if (status >= 200 && status < 300) return "sent";
  if (status === 429) return "limited";
  return "error";
}

export const CONFIRM_COPY: Readonly<
  Record<ConfirmStep, { a: string; b: string; line: (mail: string) => string }>
> = {
  ready: {
    a: "Confirm your",
    b: "email",
    line: (mail) => `Confirm ${mail}.`,
  },
  confirming: {
    a: "Confirm your",
    b: "email",
    line: (mail) => `Confirm ${mail}.`,
  },
  password: {
    a: "Set a",
    b: "password",
    line: (mail) => `Choose a password for ${mail}.`,
  },
  signin: {
    a: "Sign in",
    b: "first",
    line: () =>
      "This link works for the account that asked for it. Sign in, and you come back here to confirm.",
  },
  otheraccount: {
    a: "Wrong",
    b: "account",
    line: () =>
      "This link is for a different Needt account than the one you’re signed in to. Switch accounts to confirm it.",
  },
  confirmed: {
    a: "Email",
    b: "confirmed",
    line: (mail) => `${mail} is confirmed.`,
  },
  expired: {
    a: "This link has",
    b: "expired",
    line: () => "Send yourself a new link.",
  },
  invalid: {
    a: "This link doesn’t",
    b: "work",
    line: () => "It was already used. Send a new one.",
  },
  error: {
    a: "Confirm your",
    b: "email",
    line: () => "Try again in a moment.",
  },
};

/**
 * Where "Sign in" on the add-email link, or on the form when the last sign-in
 * is too old, goes: the sign-in page, told to come back to this very address.
 * The return path goes through `safeCallbackPath`, so it can only be an
 * address on this site, never an outside one. `reauth=1` tells the sign-in
 * page to show the form even when the browser still holds a session: that
 * session is the one that was just refused (revoked, deactivated, too old), and
 * redirecting straight back to the link would be an endless loop.
 */
export function signInReturningTo(returnPath: string): string {
  const back = safeCallbackPath(returnPath);
  return `/auth/signin?callbackUrl=${encodeURIComponent(back)}&reauth=1`;
}
