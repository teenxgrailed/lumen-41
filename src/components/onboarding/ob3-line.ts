import { coParse } from "@/components/needt/composer/co-parse";

import { newDate, toLocalDateKey } from "@/lib/date-utils";
import { OWN_AREA, type OwnTask } from "@/lib/onboarding/answers";

const NO_WORDS = { projects: [], aliases: {}, labels: [] };
const pad = (n: number) => String(n).padStart(2, "0");
const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));

/** "at 5" with no am or pm: the afternoon up to 7, else the hour it says. */
const BARE_HOUR = /\bat (\d{1,2})\b(?![:.\d]|\s?(?:am|pm|h\b|m\b|min))/i;
const TIMES_A_WEEK = /\b(\d)\s*[x×]\s*(?:(?:a|per)\s+)?(?:week|wk)?\b/i;
const DAILY = /\b(?:every ?day|daily)\b/i;

/**
 * The one line a new person types, read by the app's own composer: "Call Anna
 * tomorrow at 5pm 20 min" says a day, a time and a length, and the rest is the
 * title. Half an hour when it says no length.
 */
export function readLine(line: string, now: Date): OwnTask {
  const times = TIMES_A_WEEK.exec(line);
  const rep = DAILY.test(line) ? 7 : times ? clamp(Number(times[1]), 1, 7) : 1;
  const text = line.replace(TIMES_A_WEEK, " ").replace(DAILY, " ").trim();
  const { found } = coParse(text, now, NO_WORDS);
  const spans = [found.duration, found.date, found.time].flatMap((f) =>
    f ? [f.span] : []
  );
  let minutes = found.time?.minutes ?? null;
  const bare = minutes === null ? BARE_HOUR.exec(text) : null;
  if (bare && Number(bare[1]) < 24) {
    const hour = Number(bare[1]);
    minutes = (hour >= 1 && hour <= 7 ? hour + 12 : hour) * 60;
    spans.push({ from: bare.index, to: bare.index + bare[0].length });
  }
  /* What the plan already says ("tomorrow at 5") leaves the title: tomorrow it
     would be wrong there. */
  let title = spans
    .sort((a, b) => b.from - a.from)
    .reduce((t, { from, to }) => t.slice(0, from) + " " + t.slice(to), text);
  title = title.replace(/\s{2,}/g, " ").trim() || line.trim();
  return {
    id: "own1",
    area: OWN_AREA,
    title: title.slice(0, 120),
    minutes: clamp(Math.round(found.duration?.minutes ?? 30), 5, 240),
    rep,
    /* A repeat has its days from the plan, not one date. */
    day: rep === 1 && found.date ? toLocalDateKey(found.date.on) : null,
    time:
      rep === 1 && minutes !== null
        ? `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
        : null,
    line,
  };
}

/** "today", "tomorrow", "Monday" within a week, then "20 January". */
export function dayWords(date: string, now: Date = newDate()): string {
  const today = toLocalDateKey(now);
  const ahead = Math.round(
    (Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) /
      86_400_000
  );
  if (ahead === 0) return "today";
  if (ahead === 1) return "tomorrow";
  const day = newDate(`${date}T12:00:00`);
  return ahead > 1 && ahead < 7
    ? day.toLocaleDateString("en", { weekday: "long" })
    : day.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
}
