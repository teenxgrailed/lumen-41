/**
 * The plan board of a project, as the roadmap reads it. Pure: strings and
 * plain rows in, strings and ids out.
 *
 * A board is what the roadmap mode of the `/needt` skill keeps (see its
 * `skills/needt/references/roadmap.md`): a page
 * "Plan · <project>" with a `## Log` section of lines like
 * `- 2026-11-02 · complete · Auth flow · PR #41 merged` and `### Handoff <date>`
 * blocks holding `- next session should: <one line>`; one task per milestone,
 * chained with `dependsOnId`; and `plan-page: <pageId>` in the project's
 * description.
 */
import { chainOrder } from "@/lib/needt3/roadmap-stages";

/** The plan page id a project's description names (`plan-page: <id>`), if any. */
export function planPageIdOf(
  description: string | null | undefined
): string | null {
  const m = /(?:^|\s)plan-page:\s*([A-Za-z0-9_-]{6,64})/i.exec(
    description ?? ""
  );
  return m ? m[1] : null;
}

const MAX_LINE = 240;

/** Markdown escapes and emphasis marks off a line, spaces collapsed, length capped. */
function plain(line: string): string {
  const text = line
    .replace(/\\([\\`*_{}[\]()#+\-.!|~<>·:])/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > MAX_LINE ? `${text.slice(0, MAX_LINE - 1)}…` : text;
}

const DATE = /(\d{4}-\d{2}-\d{2})/;

/**
 * "Where we are", one line, from the plan page as Markdown:
 *   1. the "next session should:" line of the newest `Handoff` block (the one
 *      with the latest date in its heading; with no dates, the last one);
 *   2. else the newest log line `- YYYY-MM-DD · verb · ...` (latest date; the
 *      later line wins a tie);
 *   3. else null.
 */
export function whereWeAre(markdown: string | null | undefined): string | null {
  if (!markdown) return null;
  const lines = markdown.split(/\r?\n/);

  // Handoff blocks: a heading that says Handoff, up to the next heading.
  const handoffs: { date: string; at: number; next: string | null }[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const heading = /^#{1,6}\s+(.*)$/.exec(lines[i]);
    if (!heading || !/\bhandoff\b/i.test(heading[1])) continue;
    let next: string | null = null;
    for (let j = i + 1; j < lines.length; j += 1) {
      if (/^#{1,6}\s/.test(lines[j])) break;
      const m =
        /^\s*(?:[-*+]\s+)?(?:\*\*)?next session should:?(?:\*\*)?:?\s*(.+)$/i.exec(
          lines[j]
        );
      if (m && plain(m[1])) {
        next = plain(m[1]);
        break;
      }
    }
    handoffs.push({
      date: DATE.exec(heading[1])?.[1] ?? "",
      at: i,
      next,
    });
  }
  const newest = [...handoffs].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.at - b.at
  );
  const fromHandoff = newest.reverse().find((h) => h.next);
  if (fromHandoff?.next) return fromHandoff.next;

  // Log lines, newest by date, the later line on a tie.
  let best: { date: string; text: string } | null = null;
  for (const line of lines) {
    const m = /^\s*[-*+]\s+(\d{4}-\d{2}-\d{2})\s*·\s*(.+)$/.exec(line);
    if (!m) continue;
    if (!best || m[1] >= best.date) {
      best = { date: m[1], text: plain(`${m[1]} · ${m[2]}`) };
    }
  }
  return best?.text ?? null;
}

/** What `boardMilestoneIds` needs of a task. */
export interface BoardTask {
  id: string;
  dependsOnId: string | null;
  /** Creation order, 0 first. */
  natural: number;
}

/**
 * The board's milestone tasks among a project's tasks: those in a
 * `dependsOnId` chain (one waits on another task of the project, or another
 * task of the project waits on it), in chain order. Tasks have no parent here
 * (steps are `parts`), so every other task is a loose task, not a milestone.
 */
export function boardMilestoneIds(tasks: readonly BoardTask[]): string[] {
  const ids = new Set(tasks.map((t) => t.id));
  const inChain = new Set<string>();
  for (const t of tasks) {
    if (t.dependsOnId && t.dependsOnId !== t.id && ids.has(t.dependsOnId)) {
      inChain.add(t.id);
      inChain.add(t.dependsOnId);
    }
  }
  return chainOrder(
    tasks
      .filter((t) => inChain.has(t.id))
      .map((t) => ({ id: t.id, after: t.dependsOnId, natural: t.natural }))
  ).map((t) => t.id);
}
