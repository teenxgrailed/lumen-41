/**
 * Work that belongs to an agent, not to the person: the agent hub keeps its
 * items apart from the person's tasks, but an agent that writes through the API
 * (Grok Bot, a routine) still leaves ordinary task rows behind, titled with its
 * own tag: "[grok:Needt Social] Post: IG, X, Threads". Those rows never produce
 * the person's overdue, deadline or focus nudges; the hub's own alert path
 * (`pushOwnerAlert`) is how an agent reaches the owner.
 */
const AGENT_NAMES =
  "grok|claude|codex|gemini|gpt|openai|agent|bot|routine|hub|needt-bot";

/** "[grok:Needt Social]", "[claude]", "[agent: deploy]" at the start of a text. */
export const AGENT_TAG = new RegExp(
  `^\\s*\\[(?:${AGENT_NAMES})(?:\\s*:[^\\]]{0,60})?\\]\\s*`,
  "i"
);

/** The text without a leading agent tag; the text itself when nothing is left. */
export function stripAgentTag(text: string): string {
  let out = text;
  for (let i = 0; i < 3 && AGENT_TAG.test(out); i += 1) {
    out = out.replace(AGENT_TAG, "");
  }
  return out.trim() === "" ? text : out;
}

/** A task an agent made for itself or for another agent. */
export function isAgentTitle(title: string | null | undefined): boolean {
  return Boolean(title && AGENT_TAG.test(title));
}
