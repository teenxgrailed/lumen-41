/**
 * Where a browser keeps unfinished setup answers, and when they go. Light on
 * purpose (no schema, no zod): every page of Needt runs the sweep.
 */
import { newDate } from "@/lib/date-utils";

/** The account's own copy, tied to its email (ob3-owned-draft.ts). */
export const OWNED_DRAFT_KEY = "ob3-draft-owned";
/** Somebody with no account yet (ob3-visitor-draft.ts). */
export const VISITOR_DRAFT_KEY = "ob3-draft-visitor";
/** How long either copy is used. */
export const SETUP_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * When the copy about to be written under `key` ends. One that is still good
 * keeps its end, so the day counts from the first write and writing again never
 * renews it. `owns` says whether the kept copy is the writer's own.
 */
export function draftExpiry(
  key: string,
  owns: (kept: { email?: unknown }) => boolean = () => true
): number {
  const now = newDate().getTime();
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null && isFresh(raw)) {
      const kept = JSON.parse(raw) as { email?: unknown; expires: number };
      if (owns(kept)) return kept.expires;
    }
  } catch {
    /* blocked storage: the write that follows fails too */
  }
  return now + SETUP_DRAFT_TTL_MS;
}

/**
 * Deletes copies that are too old to be used, or unreadable. Without it a
 * person who never opened the setup again kept their name and tasks in the
 * browser for good. Signed in, the visitor's copy has no owner any more and
 * goes whatever its age.
 */
export function sweepSetupDrafts({ signedIn }: { signedIn: boolean }) {
  try {
    if (signedIn) localStorage.removeItem(VISITOR_DRAFT_KEY);
    for (const key of [OWNED_DRAFT_KEY, VISITOR_DRAFT_KEY]) {
      const raw = localStorage.getItem(key);
      if (raw !== null && !isFresh(raw)) localStorage.removeItem(key);
    }
  } catch {
    /* blocked storage holds nothing */
  }
}

function isFresh(raw: string): boolean {
  try {
    const { expires } = JSON.parse(raw) as { expires?: unknown };
    return typeof expires === "number" && expires > newDate().getTime();
  } catch {
    return false;
  }
}
