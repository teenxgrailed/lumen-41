/**
 * The Focus window's arithmetic, in one place and free of React (prototype
 * focus.jsx: fcPlanned, fcClock, fcFinish, the length and task rules).
 *
 * The server owns the clock: a session is `startedAt` plus the pauses, and
 * every number here is derived from that row and a `now` the caller supplies,
 * so a reload, a second tab or a face swap all show the same seconds.
 */
import { formatInTimeZone, newDate } from "@/lib/date-utils";
import { effectiveElapsedSeconds, formatClock } from "@/lib/focus-timer";

/** How hard a running session is to leave; the server's `strictness`. */
export type FocusStrictness = "NORMAL" | "TIMEOUT" | "DEEP_FOCUS";

/** The slice of the server's FocusSession row the window reads. */
export interface FocusRow {
  id: string;
  taskId: string | null;
  intention: string | null;
  plannedMinutes: number | null;
  startedAt: string;
  pausedAt: string | null;
  pausedTotalSeconds: number;
  phase?: "FOCUS" | "SHORT_BREAK" | "LONG_BREAK";
  strictness?: FocusStrictness;
}

/** A session as the window draws it, at one instant. */
export interface FocusRun {
  id: string;
  taskId: string | null;
  intention: string | null;
  isBreak: boolean;
  paused: boolean;
  plannedMinutes: number | null;
  elapsedSec: number;
  /** Seconds left; null for a session with no planned length (it counts up). */
  leftSec: number | null;
  /** 0..1 of the planned length; 0 when there is none. */
  pct: number;
  /** The planned length has run out and the session is not paused. */
  due: boolean;
  strictness: FocusStrictness;
}

export function runOf(row: FocusRow, nowMs: number): FocusRun {
  const elapsedSec = effectiveElapsedSeconds(row, nowMs);
  const total = row.plannedMinutes != null ? row.plannedMinutes * 60 : null;
  const paused = row.pausedAt != null;
  return {
    id: row.id,
    taskId: row.taskId,
    intention: row.intention,
    isBreak: row.phase === "SHORT_BREAK" || row.phase === "LONG_BREAK",
    paused,
    plannedMinutes: row.plannedMinutes,
    elapsedSec,
    leftSec: total == null ? null : Math.max(total - elapsedSec, 0),
    pct: total ? Math.min(elapsedSec / total, 1) : 0,
    due: total != null && !paused && elapsedSec >= total,
    strictness: row.strictness ?? "NORMAL",
  };
}

/** What the clock shows: time left, or time spent when nothing is planned. */
export const clockOf = (run: FocusRun) =>
  formatClock(run.leftSec ?? run.elapsedSec);

/** The wall-clock time the session ends, "16:17"; null when it has no end. */
export function endsAt(run: FocusRun, nowMs: number, timeZone: string) {
  if (run.leftSec == null) return null;
  return formatInTimeZone(
    newDate(nowMs + run.leftSec * 1000),
    timeZone,
    "HH:mm"
  );
}

/* ---------- setup ---------- */

export const LENGTHS = ["25", "50", "90", "custom"] as const;
export type LengthChoice = (typeof LENGTHS)[number];
/**
 * What can play under a session. "off" is silence. Everything up to the lo-fi
 * tracks is made by the browser itself (Web Audio, no download); the "lofi-*"
 * ids are the four CC0 tracks in /public/focus-sounds (see its CREDITS.md),
 * fetched only when picked. Why each generated sound is here, and what the
 * evidence for it is: docs/focus-sounds.md.
 */
export const SOUNDS = [
  "off",
  "adhd",
  "pulse",
  "brown",
  "pink",
  "rainfall",
  "stream",
  "waves",
  "beta",
  "lofi-loop",
  "lofi-chill",
  "lofi-rain",
  "lofi-country",
] as const;
export type Sound = (typeof SOUNDS)[number];

export const MIN_LENGTH = 1;
export const MAX_LENGTH = 240;
export const BREAK_MINUTES = 5;
/** The server accepts 1..60 minutes per extension. */
export const MORE_MINUTES = 5;
/** A quick start (Home's Start focus, a task's sheet) runs this long. */
export const QUICK_MINUTES = 25;

export const isSound = (v: unknown): v is Sound =>
  typeof v === "string" && (SOUNDS as readonly string[]).includes(v);

/**
 * The saved choice as a sound. Before the sounds were real the pref held
 * "rain", "cafe" or "noise" (labels only, nothing played): "noise" becomes the
 * default brown noise, the other two stay silent rather than surprise anyone
 * (which is why the generated rain is "rainfall", not "rain").
 */
export const soundOf = (v: unknown): Sound =>
  isSound(v) ? v : v === "noise" ? "brown" : "off";

/** Where a track lives; null for silence and the generated noises. */
export const trackUrl = (s: Sound): string | null =>
  s.startsWith("lofi-") ? `/focus-sounds/${s}.m4a` : null;

/** The picker's groups, in order: silence, then by what the sound is for. */
export const SOUND_GROUPS: readonly {
  id: "off" | "focus" | "noise" | "nature" | "headphones" | "lofi";
  items: readonly Sound[];
}[] = [
  { id: "off", items: ["off"] },
  { id: "focus", items: ["adhd", "pulse"] },
  { id: "noise", items: ["brown", "pink"] },
  { id: "nature", items: ["rainfall", "stream", "waves"] },
  { id: "headphones", items: ["beta"] },
  {
    id: "lofi",
    items: ["lofi-loop", "lofi-chill", "lofi-rain", "lofi-country"],
  },
];

/** Generated noise and tones vs a recorded track: each has its own ceiling. */
export type SoundKind = "off" | "generated" | "track";
export const soundKind = (s: Sound): SoundKind =>
  s === "off" ? "off" : s.startsWith("lofi-") ? "track" : "generated";

/** Binaural beats need a different tone in each ear. */
export const needsHeadphones = (s: Sound) => s === "beta";

/* ---------- volume ---------- */

/** `UserSettings.prefs` key for the sound's loudness, 0..100. */
export const FOCUS_VOLUME_PREF = "focusVolume";
/**
 * The default sits low on purpose: noise studies ran near 80 dB, which a
 * browser cannot calibrate, and long sessions should stay well under 85 dBA.
 */
export const DEFAULT_VOLUME = 50;

/** A stored volume as a whole number 0..100; anything else is the default. */
export function volumeOf(v: unknown): number {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) return DEFAULT_VOLUME;
  return Math.round(Math.min(100, Math.max(0, n)));
}

/** Gain at the default volume (the levels the sounds shipped with). */
const BASE_GAIN: Record<Exclude<SoundKind, "off">, number> = {
  generated: 0.22,
  track: 0.6,
};

/**
 * The gain a sound plays at. Loudness follows the square of the slider
 * (an audio taper, so the low half is not all near-silent), the default
 * volume gives the base gain, and nothing goes above 1 (no clipping).
 */
export function gainFor(s: Sound, volume: number): number {
  const kind = soundKind(s);
  if (kind === "off") return 0;
  const v = volumeOf(volume) / DEFAULT_VOLUME;
  return Math.min(1, BASE_GAIN[kind] * v * v);
}

/** The saved default length ("50") as a choice and a custom box. */
export function lengthFromPref(pref: unknown): {
  len: LengthChoice;
  custom: string;
} {
  const s = String(pref ?? "50");
  if (s === "25" || s === "50" || s === "90") return { len: s, custom: "40" };
  return { len: "custom", custom: s };
}

/** The minutes a choice means, and whether the custom box is out of range. */
export function lengthMinutes(len: LengthChoice, custom: string) {
  const n = parseInt(custom, 10);
  const bad = len === "custom" && !(n >= MIN_LENGTH && n <= MAX_LENGTH);
  const minutes =
    len === "custom"
      ? Math.max(MIN_LENGTH, Math.min(MAX_LENGTH, n || 0))
      : parseInt(len, 10);
  return { minutes, bad };
}

interface TaskLike {
  id: string;
  title: string;
  done: boolean;
  noSlot: boolean;
  trashedAt: string | null;
}

/** Tasks a session can be about: open, placed or not, not in Trash. */
export const openTasks = <T extends TaskLike>(
  tasks: readonly T[] | undefined
) => (tasks ?? []).filter((t) => !t.done && !t.noSlot && !t.trashedAt);

/** The chosen task first, then the next open ones; six cards at most. */
export function taskChoices<T extends TaskLike>(
  open: readonly T[],
  chosenId: string
): T[] {
  const chosen = open.find((t) => t.id === chosenId);
  return (chosen ? [chosen] : [])
    .concat(open.filter((t) => t !== chosen))
    .slice(0, 6);
}

export function taskOf<T extends { id: string; title: string }>(
  tasks: readonly T[] | undefined,
  run: Pick<FocusRun, "taskId" | "intention">
): T | null {
  const list = tasks ?? [];
  return (
    (run.taskId ? list.find((t) => t.id === run.taskId) : undefined) ??
    list.find((t) => t.title === run.intention) ??
    null
  );
}

/** The session's own words: what it is for, else the task, else "Focus". */
export function intentionOf(purpose: string, task: { title: string } | null) {
  return purpose.trim() || task?.title || "Focus";
}

/** Next task after this one: the first open task that is not the one just done. */
export function nextTask<T extends TaskLike>(
  tasks: readonly T[] | undefined,
  exceptId: string | null
): T | null {
  return openTasks(tasks).find((t) => t.id !== exceptId) ?? null;
}

/* ---------- the notice and the tab ---------- */

export const startedLine = (minutes: number, title: string) =>
  `Focus started · ${minutes} min on “${title}”`;

const TAB_PREFIX = /^\d{2,}:\d{2} · /;

/** The tab's title with the running clock in front; a null clock takes it off. */
export function tabTitle(current: string, clock: string | null) {
  const base = current.replace(TAB_PREFIX, "");
  return clock ? `${clock} · ${base}` : base;
}

/* ---------- ending ---------- */

/** What the End view says: minutes, the task, how it ended. */
export interface FocusSummary {
  minutes: number;
  title: string;
  taskId: string | null;
  how: "complete" | "stopped";
  /** Opened from a Focus-ended push: only the ask, no numbers to show. */
  bare?: boolean;
}

export function summaryOf(
  run: FocusRun,
  title: string,
  how: FocusSummary["how"]
): FocusSummary {
  return {
    minutes: Math.round(run.elapsedSec / 60),
    title,
    taskId: run.taskId,
    how,
  };
}

/** Today's numbers from `GET /api/focus` (see useFocusStats). */
export interface FocusStats {
  minutesToday: number;
  sessionsWeek: number;
  streak: number;
}

export function statsFromApi(body: {
  stats?: { currentStreak?: number } | null;
  weeklyReport?: {
    sessionsCompleted?: number;
    sessionsFocused?: number;
    dailyMinutes?: { minutes: number }[];
  } | null;
}): FocusStats {
  const days = body.weeklyReport?.dailyMinutes ?? [];
  return {
    minutesToday: days.length ? (days[days.length - 1]?.minutes ?? 0) : 0,
    sessionsWeek:
      body.weeklyReport?.sessionsFocused ??
      body.weeklyReport?.sessionsCompleted ??
      0,
    streak: body.stats?.currentStreak ?? 0,
  };
}
