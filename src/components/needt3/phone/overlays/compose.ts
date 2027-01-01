/**
 * What the phone composer makes of a typed line: pure, so the rules are
 * provable without a browser. The words are read by the desktop composer's
 * parser (`co-parse.ts`, reused as is); this file only turns its verdict into
 * the draft `useCreateTask` takes (`createDraft`, day.ts) and into the words
 * the date / project / priority chips write back into the line.
 */
import {
  type CoFacetKind,
  type CoParse,
  type CoVocabulary,
  coParse,
} from "@/components/needt/composer/co-parse";

import { toLocalDateKey } from "@/lib/date-utils";
import { createDraft } from "@/lib/needt3/day";
import { toDate } from "@/lib/needt3/derive";
import type { V3NewTask, V3Project } from "@/lib/needt3/map";
import { projectColor } from "@/lib/needt3/project-color";
import { MONTHS } from "@/lib/needt/fixture";

/**
 * The words this person's projects are known by. Labels stay out of the
 * vocabulary on purpose: a task has no label column yet, and a parser that
 * claims "money" as a label would underline a word the task then forgets.
 */
export function vocabularyOf(projects: readonly V3Project[]): CoVocabulary {
  return {
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      hue: projectColor(p.id, p.color),
      glyph: p.icon ?? "",
    })),
    aliases: {},
    labels: [],
  };
}

/** A parsed day as the person's "YYYY-MM-DD": their own today decides "tomorrow". */
function dayOfFacet(facet: { text: string; on: Date }, today: string): string {
  const words = facet.text.replace(/^(by|due|on)\s+/i, "");
  // "5 jan": the parser knows which January; `toDate` reads this year's.
  if (/\d/.test(words) && !/^in /i.test(words)) return toLocalDateKey(facet.on);
  return toDate(words, today) ?? toLocalDateKey(facet.on);
}

export interface ComposedTask {
  draft: V3NewTask;
  /** Everything after a `/` in the line: parts of the task, one level. */
  parts: string[];
}

/**
 * The task a parse describes. It lands on today unless the line named a day
 * (`createDraft`); a time places it on that day and fixes it there.
 * //todo: `repeat` and labels are parsed but not written; a task has no label
 * column, and the recurrence rule's format is not settled for the phone.
 */
export function composeFromParse(
  p: CoParse,
  today: string,
  notes?: string | null
): ComposedTask | null {
  const title = p.title.trim();
  if (!title) return null;
  const f = p.found;
  const draft = createDraft(
    {
      title,
      date: f.date ? dayOfFacet(f.date, today) : null,
      time: f.time ? f.time.minutes / 60 : null,
      duration: f.duration ? f.duration.minutes : null,
      projectId: f.project ? f.project.project.id : undefined,
      priority: f.priority ? f.priority.level : null,
      notes: notes?.trim() || undefined,
    },
    today
  );
  if (f.deadline) {
    draft.deadline = dayOfFacet(f.deadline, today);
    // A limit was named: "Just the day" must not pick a day past it.
    delete draft.dayByDefault;
  }
  return { draft, parts: [...p.parts] };
}

/** A typed line → the task it makes, or null while it says nothing. */
export function composeFromLine(
  line: string,
  now: Date,
  today: string,
  projects: readonly V3Project[]
): ComposedTask | null {
  const text = line.trim();
  if (!text) return null;
  return composeFromParse(coParse(text, now, vocabularyOf(projects)), today);
}

/** The facets the phone composer can write into the line. */
export type ChipKind = Extract<
  CoFacetKind,
  "date" | "time" | "duration" | "project" | "priority" | "deadline"
>;

/**
 * A chip's pick written into the line: the words the line already used for
 * that facet are replaced (so Tomorrow → Fri swaps, never doubles); with
 * nothing there the words are appended; empty `words` removes the facet.
 */
export function writeFacet(
  line: string,
  p: Pick<CoParse, "marks">,
  kind: ChipKind,
  words: string
): string {
  const mark = p.marks.find((m) => m.kind === kind);
  const out = mark
    ? line.slice(0, mark.from) + words + line.slice(mark.to)
    : words
      ? `${line.replace(/\s+$/, "")} ${words}`
      : line;
  const tidy = out.replace(/\s{2,}/g, " ").replace(/^\s+/, "");
  return words ? tidy : tidy.trimEnd();
}

/**
 * A day from the native date field ("2026-12-24") as the words the line
 * reads back ("dec 24"), with the year when the parser would take another one.
 * "" for anything that is not a date.
 */
export function dateWords(day: string, now: Date): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return "";
  const month = MONTHS[Number(m[2]) - 1];
  if (!month) return "";
  const words = `${month.toLowerCase()} ${Number(m[3])}`;
  const read = coParse(words, now).found.date;
  return read && toLocalDateKey(read.on) === day ? words : `${words} ${m[1]}`;
}

/** The last day the line can say: the parser reads "dec 24" as the next one. */
export function dateWordsMax(today: string): string {
  const [y, mo, d] = today.split("-").map(Number);
  const end = new Date(Date.UTC(y + 1, mo - 1, d - 1));
  return end.toISOString().slice(0, 10);
}

/** The words each chip offers: [label shown, words written into the line]. */
export const CHIP_ROWS: Record<
  Exclude<ChipKind, "project">,
  readonly (readonly [string, string])[]
> = {
  date: [
    ["Today", "today"],
    ["Tomorrow", "tomorrow"],
    ["This weekend", "this weekend"],
    ["Next week", "next week"],
  ],
  time: [
    ["9:00", "at 9am"],
    ["12:00", "at noon"],
    ["15:00", "at 3pm"],
    ["18:00", "at 6pm"],
  ],
  duration: [
    ["15 min", "for 15 min"],
    ["30 min", "for 30 min"],
    ["45 min", "for 45 min"],
    ["1 h", "for 1 h"],
    ["2 h", "for 2 h"],
  ],
  deadline: [
    ["Tomorrow", "by tomorrow"],
    ["Friday", "by friday"],
    ["Sunday", "by sunday"],
  ],
  priority: [
    ["Urgent", "urgent"],
    ["Important", "important"],
    ["Whenever", "whenever"],
  ],
};

/* ── Adding: nothing is cleared or closed before the server has said yes ─── */

/** A line can be sent when it says something and no send is already running. */
export function canCommit(
  composed: ComposedTask | null,
  pending: boolean
): composed is ComposedTask {
  return composed !== null && !pending;
}

/** What the sheet does once the create call has settled. */
export interface CommitOutcome<T> {
  ok: boolean;
  /** Clear the line and shut the sheet; false keeps both for another try. */
  clear: boolean;
  close: boolean;
  value?: T;
}

/**
 * Run the create call and decide what the sheet does with its answer: on
 * success the line is cleared and the sheet closes; on failure the text stays
 * and the sheet stays open (the write hook has already said what went wrong).
 */
export async function settleCommit<T>(
  send: () => Promise<T>
): Promise<CommitOutcome<T>> {
  try {
    const value = await send();
    return { ok: true, clear: true, close: true, value };
  } catch {
    return { ok: false, clear: false, close: false };
  }
}
