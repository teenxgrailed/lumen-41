/**
 * The first field works from the first paint. The server sends the screen
 * ready to read; on a slow phone its script follows seconds later, and what
 * was typed in between would be lost. This inline listener remembers it.
 */
type LineWindow = Window & { __ob3Line?: string | null };

export const EARLY_LINE_SCRIPT = `document.addEventListener("input",function f(e){if(window.__ob3Line===null){document.removeEventListener("input",f,true);return}var t=e.target;if(t&&t.closest&&t.closest(".ob3-line"))window.__ob3Line=t.value},true)`;

/** What was typed before the flow could answer, once. */
export function takeEarlyLine(): string {
  const w = window as LineWindow;
  const line = w.__ob3Line ?? "";
  w.__ob3Line = null;
  return line.slice(0, 200);
}
