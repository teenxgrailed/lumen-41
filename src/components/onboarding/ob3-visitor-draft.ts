/**
 * The `/start` answers of somebody with no account yet, kept in this browser
 * so that a closed tab is not a lost week. Good for 24 hours, like the
 * account's own copy (ob3-owned-draft.ts); making an account removes it.
 * Nothing of it goes to the server.
 */
import { newDate } from "@/lib/date-utils";
import {
  type OnboardingAnswers,
  onboardingAnswersSchema,
} from "@/lib/onboarding/answers";
import {
  SETUP_DRAFT_TTL_MS,
  VISITOR_DRAFT_KEY,
} from "@/lib/onboarding/setup-drafts";

export interface VisitorDraft {
  a: OnboardingAnswers;
  step: string;
  /** What stands in the first field, placed or not. */
  line?: string;
}

export function writeVisitorDraft(draft: VisitorDraft) {
  try {
    localStorage.setItem(
      VISITOR_DRAFT_KEY,
      JSON.stringify({
        ...draft,
        expires: newDate().getTime() + SETUP_DRAFT_TTL_MS,
      })
    );
  } catch {
    /* blocked storage: a new tab starts over */
  }
}

/** Null: none, too old or unreadable. */
export function readVisitorDraft(): VisitorDraft | null {
  try {
    const raw = localStorage.getItem(VISITOR_DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<VisitorDraft> & { expires?: unknown };
    const a = onboardingAnswersSchema.safeParse(d.a);
    if (
      typeof d.expires !== "number" ||
      d.expires <= newDate().getTime() ||
      !a.success
    ) {
      clearVisitorDraft();
      return null;
    }
    return {
      a: a.data,
      step: typeof d.step === "string" ? d.step : "",
      line: typeof d.line === "string" ? d.line.slice(0, 200) : "",
    };
  } catch {
    return null;
  }
}

export function clearVisitorDraft() {
  try {
    localStorage.removeItem(VISITOR_DRAFT_KEY);
  } catch {
    /* nothing was written either */
  }
}
