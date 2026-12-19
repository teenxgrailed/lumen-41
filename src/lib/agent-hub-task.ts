/**
 * Agent Hub tasks (owner decision, 19.12.26).
 *
 * A task whose title starts with a bot tag, `[grok:Needt Social] Post: ...`,
 * was handed to one of the person's bots through Agent Hub. It is the bot's
 * work, not the person's own, so their lists leave it out until they turn on
 * "Show Agent Hub tasks and questions" (`prefs.showAgentHubTasks`, off by
 * default). Only the lists hide it: the API, MCP and the bots still see it.
 */

/** `[bot:label]` at the very start of a title: a lower-case id, a colon, anything but `]`. */
export const AGENT_HUB_TAG_RE = /^\[[a-z][\w-]*:[^\]]*\]/i;

/** The pref key that turns the hiding off. */
export const SHOW_AGENT_HUB_TASKS_PREF = "showAgentHubTasks";

/** The leading tag of a title (`[grok:Needt Social]`), or null for an ordinary task. */
export function agentHubTag(title: string | null | undefined): string | null {
  if (!title) return null;
  const m = AGENT_HUB_TAG_RE.exec(title.trimStart());
  return m ? m[0] : null;
}

/** The bot's id from the tag (`grok` for `[grok:Needt Social]`), or null. */
export function agentHubBot(title: string | null | undefined): string | null {
  const tag = agentHubTag(title);
  return tag ? tag.slice(1, tag.indexOf(":")) : null;
}

export function isAgentHubTask(task: { title?: string | null }): boolean {
  return agentHubTag(task.title) !== null;
}

/** The list without the tasks handed to bots. Same array when there are none. */
export function withoutAgentHubTasks<T extends { title?: string | null }>(
  list: readonly T[]
): T[] {
  return list.some(isAgentHubTask)
    ? list.filter((t) => !isAgentHubTask(t))
    : (list as T[]);
}
