/**
 * The `/start` answers, kept where a new tab of this browser can read them:
 * the confirmation mail's link opens one. Tied to the account's email and good
 * for 24 hours from the first write; sign-out clears it with the rest of the account's
 * localStorage, and writing the week removes it. Nothing of it goes to the
 * server: an unconfirmed address may not be the person's own.
 */
import { newDate } from "@/lib/date-utils";
import {
  type OnboardingAnswers,
  onboardingAnswersSchema,
} from "@/lib/onboarding/answers";
import { OWNED_DRAFT_KEY, draftExpiry } from "@/lib/onboarding/setup-drafts";

const same = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

export function writeOwnedDraft<T extends { a: OnboardingAnswers }>(
  email: string,
  draft: T
) {
  try {
    localStorage.setItem(
      OWNED_DRAFT_KEY,
      JSON.stringify({
        ...draft,
        email,
        expires: draftExpiry(
          OWNED_DRAFT_KEY,
          (kept) => typeof kept.email === "string" && same(kept.email, email)
        ),
      })
    );
  } catch {
    /* blocked storage: a new tab asks again */
  }
}

/** This account's draft, or null: none, another's, too old or unreadable. */
export function readOwnedDraft<T extends { a: OnboardingAnswers }>(
  email: string
): T | null {
  try {
    const raw = localStorage.getItem(OWNED_DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as T & { email?: unknown; expires?: unknown };
    if (typeof d.expires !== "number" || d.expires <= newDate().getTime()) {
      localStorage.removeItem(OWNED_DRAFT_KEY);
      return null;
    }
    if (typeof d.email !== "string" || !same(d.email, email)) return null;
    const a = onboardingAnswersSchema.safeParse(d.a);
    return a.success ? { ...d, a: a.data } : null;
  } catch {
    return null;
  }
}

export function clearOwnedDraft() {
  try {
    localStorage.removeItem(OWNED_DRAFT_KEY);
  } catch {
    /* nothing was written either */
  }
}
