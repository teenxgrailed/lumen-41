// The bare address: src/app/page.tsx picks the screen (the person's "Open Needt
// on" choice), so a sign-in with no link of its own never forces Calendar.
const DEFAULT_CALLBACK_PATH = "/";

/**
 * `value` as a path on this site, or null. Parsed, not pattern-matched: the URL
 * parser drops tabs, reads `\` as `/` and resolves dot segments, so
 * "/\t/other.example" and "/..//other.example" pass a regex and still leave.
 */
export function localPath(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  if (value.startsWith("//") || /[\\\t\n\r]/.test(value)) return null;
  try {
    const url = new URL(value, "https://needt.invalid");
    return url.origin === "https://needt.invalid" &&
      !url.pathname.startsWith("//")
      ? `${url.pathname}${url.search}${url.hash}`
      : null;
  } catch {
    return null;
  }
}

/**
 * Returns a local path suitable for a post-auth redirect. Authentication entry
 * points must not accept absolute, protocol-relative, or backslash-based URLs.
 * `unknown`, because a repeated query parameter arrives as an array.
 */
export function safeCallbackPath(value: unknown): string {
  return localPath(value) ?? DEFAULT_CALLBACK_PATH;
}
