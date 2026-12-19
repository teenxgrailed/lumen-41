/**
 * The first step Always easy start gives a task when no AI answers: a small
 * deterministic line picked from the title's leading verb, so it is specific
 * to the task instead of one sentence everywhere. Plain English, at most 60
 * characters, no AI. Kept in a plain module so client code can import it
 * without pulling in the service.
 */

/**
 * The one sentence this used to be for every task. It is no longer written,
 * but rows written earlier carry it until the repair job rewrites them, so
 * every place that shows an entry treats this exact text as "no real entry"
 * and shows the generated line for the title instead.
 */
export const LEGACY_FALLBACK_ENTRY = "Open it and do the first 10 minutes.";

export const FALLBACK_ENTRY_MAX = 60;
/** The task title as far as the generic line quotes it. */
const TITLE_SHORT_MAX = 30;

/** Leading verb (lower case) to the step that starts that kind of task. */
const BY_VERB: Record<string, string> = {
  send: "Write the first line",
  write: "Write the first line",
  reply: "Write the first line",
  post: "Write the first line",
  draft: "Write the first line",
  email: "Write the first line",
  message: "Write the first line",
  fix: "List what is broken",
  repair: "List what is broken",
  order: "Open the shop page and pick it",
  buy: "Open the shop page and pick it",
  purchase: "Open the shop page and pick it",
  decide: "Write the two options down",
  choose: "Write the two options down",
  call: "Find the number and dial",
  phone: "Find the number and dial",
  ask: "Find the number and dial",
  apply: "Open the first application",
  request: "Open the form",
  book: "Open the form",
  register: "Open the form",
  learn: "Open it and read one page",
  read: "Open it and read one page",
  study: "Open it and read one page",
  clean: "Clear one surface",
  tidy: "Clear one surface",
};

/** The title cut at a word boundary to at most `max` characters (an ellipsis counts). */
function shorten(title: string, max: number): string {
  const flat = title.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const atWord = cut.lastIndexOf(" ");
  const base = atWord >= max / 2 ? cut.slice(0, atWord) : cut;
  return `${base.trimEnd()}…`;
}

/** A short first step for a task, from its title alone. Never empty. */
export function fallbackEntryFor(title: string | null | undefined): string {
  const flat = (title ?? "").replace(/\s+/g, " ").trim();
  const verb = flat
    .split(" ")[0]
    ?.toLowerCase()
    .replace(/[^a-z]/g, "");
  const known = verb ? BY_VERB[verb] : undefined;
  if (known) return known;
  const short = shorten(flat, TITLE_SHORT_MAX);
  return short
    ? `Open ${short} and do 10 minutes`
    : "Open it and do 10 minutes";
}

/**
 * The entry as a person should see it, or null for none. The old generic
 * sentence is shown as the generated line for the title, so it never appears
 * on a row, even before the repair job has rewritten it.
 */
export function displayEntry(
  entry: string | null | undefined,
  title: string | null | undefined
): string | null {
  const text = entry?.trim();
  if (!text) return null;
  return text === LEGACY_FALLBACK_ENTRY ? fallbackEntryFor(title) : text;
}
