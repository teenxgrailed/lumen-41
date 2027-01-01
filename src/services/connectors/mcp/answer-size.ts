/**
 * The ceiling on one tool answer. claude.ai refuses an answer over 150,000
 * characters, and a large one costs the person's context long before that.
 */
export const MCP_ANSWER_MAX_CHARS = 80_000;
/** Kept free for the note that says what was left out. */
const NOTE_ROOM = 1_000;

interface Cut {
  list: string;
  shown: number;
  total: number;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Found = { rows: Json[]; path: string; size: number };

/** The heaviest list with something to leave out; an outer one wins. */
function heaviestList(value: Json, path: string): Found | null {
  if (value === null || typeof value !== "object") return null;
  let best: Found | null =
    Array.isArray(value) && value.length > 1
      ? { rows: value, path, size: JSON.stringify(value).length }
      : null;
  if (best) return best;
  for (const [key, child] of Object.entries(value)) {
    const found = heaviestList(child as Json, path ? `${path}.${key}` : key);
    if (found && (!best || found.size > best.size)) best = found;
  }
  return best;
}

function noteFor(cuts: Cut[], paged: boolean, firstBlock: number): string {
  const page = cuts.find((cut) => cut.list === "blocks");
  const more = paged
    ? `Repeat the call with limit ${Math.max(1, Math.min(...cuts.map((cut) => cut.shown)))} or less and page with nextCursor.`
    : page
      ? `Read the rest with blocksFrom: ${firstBlock + page.shown}.`
      : "Get the rest with needt_list (it pages) or one object with needt_get.";
  return `This answer was too long and was cut; "truncated" says which lists and how much. ${more} Do not write a cut list or page back as if it were whole.`;
}

/**
 * The JSON text of an answer, never much over the ceiling: the ends of its
 * longest lists are left out, and the answer says so. An answer that fits is
 * returned untouched. Long single texts are not cut (a file would break).
 */
export function answerText(payload: unknown): string {
  const text = JSON.stringify(payload);
  if (!text || text.length <= MCP_ANSWER_MAX_CHARS) return text;

  const parsed = JSON.parse(text) as Json;
  const answer: { [key: string]: Json } =
    parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : { items: parsed };
  const cuts = new Map<string, Cut>();
  const target = MCP_ANSWER_MAX_CHARS - NOTE_ROOM;
  let size = JSON.stringify(answer).length;
  while (size > target) {
    const list = heaviestList(answer, "");
    if (!list) break;
    const total = list.rows.length;
    const fits = 1 - (size - target) / list.size;
    const shown = Math.min(total - 1, Math.max(1, Math.floor(total * fits)));
    list.rows.length = shown;
    cuts.set(list.path, {
      list: list.path,
      shown,
      total: cuts.get(list.path)?.total ?? total,
    });
    size = JSON.stringify(answer).length;
  }
  if (!cuts.size) return text;

  const truncated = [...cuts.values()].slice(0, 5);
  const paged = typeof answer.nextCursor === "string";
  // It points past the rows left out, which would then never be read.
  if (cuts.has("items")) delete answer.nextCursor;
  return JSON.stringify({
    ...answer,
    truncated,
    note: noteFor(
      truncated,
      paged || cuts.has("items"),
      typeof answer.blocksFrom === "number" ? answer.blocksFrom : 0
    ),
  });
}
