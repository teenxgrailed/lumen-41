/**
 * "Get started" works from the first paint. The server sends the welcome
 * screen ready to read; on a slow phone its script follows seconds later, and
 * a tap in between used to do nothing. This inline listener remembers it.
 */
type TapWindow = Window & { __ob3Tap?: number };

export const EARLY_TAP_SCRIPT = `document.addEventListener("click",function f(e){if(window.__ob3Tap===-1){document.removeEventListener("click",f,true);return}var t=e.target;if(t&&t.closest&&t.closest(".ob3-cta"))window.__ob3Tap=1},true)`;

/** True once, when the button was tapped before the flow could answer. */
export function takeEarlyTap(): boolean {
  const w = window as TapWindow;
  const tapped = w.__ob3Tap === 1;
  w.__ob3Tap = -1;
  return tapped;
}
