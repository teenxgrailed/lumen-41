/**
 * Lock-screen copy rules, one place. A push is a title (the thing: a task, a
 * habit, what happened) and a body (the one useful fact), short enough that
 * iOS does not cut it: about 40 characters for the title, 90 for the body.
 */
export const PUSH_TITLE_MAX = 40;
export const PUSH_BODY_MAX = 90;

/** Flattens whitespace and cuts at `max` characters with an ellipsis. */
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

export const pushTitle = (text: string) => clip(text, PUSH_TITLE_MAX);
export const pushBody = (text: string) => clip(text, PUSH_BODY_MAX);
