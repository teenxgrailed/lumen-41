/**
 * The small "AI" mark beside anything an assistant wrote for the person (a
 * page it created, a line of memory). It shows only when "Show AI notes and
 * memory" is on in Settings; the row it sits in carries `AI_NOTE_CLASS` so it
 * reads muted (see `src/styles/v3-overrides/ai-notes.css`).
 */
export const AI_NOTE_CLASS = "is-ai-note";

export function AiMark() {
  return (
    <span
      className="ai-mark"
      role="img"
      aria-label="Written by an assistant"
      title="Written by an assistant"
    >
      AI
    </span>
  );
}
