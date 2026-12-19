/** How many stored chat rows reach the model on each turn. */
export const CHAT_HISTORY_WINDOW = 30;
const ACTION_NOTE_CAP = 300;

type StoredRow = {
  role: string;
  content: string;
  toolPayload?: unknown;
};

/** Anything that looks like a database id or token never goes into the note. */
function plain(label: string) {
  return label
    .replace(/\s+/g, " ")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{12,}\b/gi, "")
    .replace(/\bc[a-z0-9]{23,}\b/g, "")
    .trim();
}

/**
 * "[Done earlier: Created task "X"; Moved "Y" to Fri]" from an assistant row's
 * saved actions, or "" when it took none. Labels only: no ids, no payloads.
 */
export function actionNote(toolPayload: unknown): string {
  if (!toolPayload || typeof toolPayload !== "object") return "";
  const actions = (toolPayload as { actions?: unknown }).actions;
  if (!Array.isArray(actions)) return "";
  const labels = actions
    .map((action) =>
      action && typeof action === "object"
        ? plain(String((action as { label?: unknown }).label ?? ""))
        : ""
    )
    .filter(Boolean);
  if (!labels.length) return "";
  const note = `[Done earlier: ${labels.join("; ")}]`;
  return note.length > ACTION_NOTE_CAP
    ? `${note.slice(0, ACTION_NOTE_CAP - 2).trimEnd()}…]`
    : note;
}

/** Oldest first, text rows only, with what the assistant did appended to its reply. */
export function toHistoryMessages(rowsNewestFirst: StoredRow[]) {
  return [...rowsNewestFirst]
    .reverse()
    .filter((row) => row.role === "user" || row.role === "assistant")
    .map((row) => {
      if (row.role !== "assistant") {
        return { role: "user" as const, content: row.content };
      }
      const note = actionNote(row.toolPayload);
      return {
        role: "assistant" as const,
        content: note ? `${row.content}\n${note}` : row.content,
      };
    });
}
