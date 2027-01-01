/*
 * Changes an event inside the calendar object the server already has, line by
 * line. Only the lines of what the person changed are rewritten; attendees,
 * organiser, alarms, time zones, exceptions, `X-` properties and the UID stay
 * byte for byte. Pure: text in, text out.
 */
import { isValidTimeZone } from "@/lib/caldav-vtimezone";
import {
  formatInTimeZone,
  newDate,
  wallClockAsUtc,
  zonedWallToDate,
} from "@/lib/date-utils";

export interface IcsChanges {
  title?: string;
  /** "" removes the property. */
  description?: string;
  location?: string;
  start?: Date;
  end?: Date;
  allDay?: boolean;
  /** RRULE text without the property name; "" stops the repeating. */
  recurrenceRule?: string;
}

export interface IcsPatchOptions {
  now: Date;
  /** For all-day switches and times written without a zone. */
  userTimeZone?: string;
  /** Change one occurrence of a series: the start the rule gives it. */
  occurrence?: Date;
  /** The start of the row the person edited, when it stands for a series. */
  editedFrom?: Date;
}

/** A change this patcher will not guess at; the message is for the person. */
export class IcsRefusal extends Error {}

/** One logical line: as written (with folding and line ends) and unfolded. */
interface Line {
  raw: string;
  text: string;
}

interface Prop {
  name: string;
  params: string[];
  value: string;
}

function splitLines(ics: string): Line[] {
  const lines: Line[] = [];
  for (const raw of ics.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const body = raw.replace(/\r?\n$/, "");
    const last = lines[lines.length - 1];
    if (last && /^[ \t]/.test(body)) {
      last.raw += raw;
      last.text += body.slice(1);
    } else {
      lines.push({ raw, text: body });
    }
  }
  return lines;
}

/** `NAME;P=a;Q="b:c":value`, quotes respected. */
function parseProp(text: string): Prop | null {
  const parts: string[] = [];
  let quoted = false;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === ";" || c === ":")) {
      parts.push(text.slice(from, i));
      from = i + 1;
      if (c === ":") {
        return {
          name: parts[0].toUpperCase(),
          params: parts.slice(1),
          value: text.slice(from),
        };
      }
    }
  }
  return null;
}

const param = (prop: Prop, name: string) =>
  prop.params
    .find((p) => p.toUpperCase().startsWith(`${name}=`))
    ?.slice(name.length + 1)
    .replace(/^"|"$/g, "");

const escapeText = (value: string) =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");

const unescapeText = (value: string) =>
  value.replace(/\\([\\;,nN])/g, (_, c: string) =>
    c === "n" || c === "N" ? "\n" : c
  );

/** Folds at 75 octets, never inside a character. */
function fold(text: string, eol: string): string {
  let out = "";
  let used = 0;
  for (const char of text) {
    const size = Buffer.byteLength(char);
    if (used + size > 75) {
      out += `${eol} `;
      used = 1;
    }
    out += char;
    used += size;
  }
  return out + eol;
}

interface Range {
  begin: number;
  end: number;
}

function vevents(lines: Line[]): Range[] {
  const found: Range[] = [];
  let begin = -1;
  lines.forEach((line, i) => {
    const text = line.text.trim().toUpperCase();
    if (text === "BEGIN:VEVENT") begin = i;
    if (text === "END:VEVENT" && begin >= 0) {
      found.push({ begin, end: i });
      begin = -1;
    }
  });
  return found;
}

/** The event's own properties: not those of an alarm inside it. */
function ownProps(block: Line[]): Array<{ at: number; prop: Prop }> {
  const out: Array<{ at: number; prop: Prop }> = [];
  let depth = 0;
  for (let i = 1; i < block.length - 1; i += 1) {
    const prop = parseProp(block[i].text);
    if (!prop) continue;
    if (prop.name === "BEGIN") depth += 1;
    else if (prop.name === "END") depth -= 1;
    else if (depth === 0) out.push({ at: i, prop });
  }
  return out;
}

const find = (block: Line[], name: string) =>
  ownProps(block).find((p) => p.prop.name === name);

/** Replaces the property (every copy), adds it, or with null removes it. */
function setProp(
  block: Line[],
  name: string,
  text: string | null,
  eol: string
): void {
  const at = ownProps(block)
    .filter((p) => p.prop.name === name)
    .map((p) => p.at);
  const line = text === null ? [] : [{ raw: fold(text, eol), text }];
  if (at.length > 0) {
    for (const i of at.slice(1).reverse()) block.splice(i, 1);
    block.splice(at[0], 1, ...line);
    return;
  }
  // New properties go before the first alarm, else before END:VEVENT.
  const nested = block.findIndex((l, i) => i > 0 && /^BEGIN:/i.test(l.text));
  block.splice(nested > 0 ? nested : block.length - 1, 0, ...line);
}

/* ---------- times ---------- */

type Form =
  | { kind: "date" }
  /** `foreign`: written in a zone only that server knows. */
  | { kind: "utc"; foreign?: boolean }
  | { kind: "floating" }
  | { kind: "zoned"; zone: string };

function formOf(prop: Prop): Form {
  if (
    param(prop, "VALUE")?.toUpperCase() === "DATE" ||
    /^\d{8}$/.test(prop.value)
  )
    return { kind: "date" };
  if (/Z$/i.test(prop.value)) return { kind: "utc" };
  const zone = param(prop, "TZID");
  if (!zone) return { kind: "floating" };
  // A zone only this server knows cannot be computed in. New references are
  // written as plain instants; a change of the event's own time is refused.
  if (!isValidTimeZone(zone)) return { kind: "utc", foreign: true };
  return { kind: "zoned", zone };
}

const zoneOf = (form: Form, userZone: string) =>
  form.kind === "zoned"
    ? form.zone
    : form.kind === "floating"
      ? userZone
      : "UTC";

/** The wall clock a value shows, held in the UTC fields of a Date. */
function wallOfValue(value: string): Date {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d))?Z?$/i.exec(
    value.trim()
  );
  if (!m) throw new IcsRefusal("This event's time could not be read.");
  return newDate(
    Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))
  );
}

const stamp = (wall: Date, dateOnly: boolean) =>
  formatInTimeZone(wall, "UTC", dateOnly ? "yyyyMMdd" : "yyyyMMdd'T'HHmmss");

function timeLine(name: string, wall: Date, form: Form): string {
  if (form.kind === "date") return `${name};VALUE=DATE:${stamp(wall, true)}`;
  if (form.kind === "utc") return `${name}:${stamp(wall, false)}Z`;
  if (form.kind === "zoned")
    return `${name};TZID=${form.zone}:${stamp(wall, false)}`;
  return `${name}:${stamp(wall, false)}`;
}

const instantOf = (wall: Date, form: Form, userZone: string) =>
  form.kind === "date" ? wall : zonedWallToDate(wall, zoneOf(form, userZone));

const wallOf = (instant: Date, form: Form, userZone: string) =>
  form.kind === "date"
    ? newDate(`${formatInTimeZone(instant, "UTC", "yyyy-MM-dd")}T00:00:00Z`)
    : wallClockAsUtc(instant, zoneOf(form, userZone));

const DAY = 86_400_000;

function durationMs(value: string): number {
  const m =
    /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
      value.trim()
    );
  if (!m) return 0;
  const [, w, d, h, min, s] = m.map((x) => Number(x ?? 0));
  return ((w * 7 + d) * 86_400 + h * 3600 + min * 60 + s) * 1000;
}

/** Start and length (on the wall clock) of a block, and how they are written. */
function timesOf(block: Line[]) {
  const startProp = find(block, "DTSTART")?.prop;
  if (!startProp) throw new IcsRefusal("This event has no start time.");
  const form = formOf(startProp);
  const start = wallOfValue(startProp.value);
  const endProp = find(block, "DTEND")?.prop;
  const duration = find(block, "DURATION")?.prop;
  const length = endProp
    ? wallOfValue(endProp.value).getTime() - start.getTime()
    : duration
      ? durationMs(duration.value)
      : form.kind === "date"
        ? DAY
        : 0;
  return { form, start, length };
}

function writeTimes(
  block: Line[],
  start: Date,
  length: number,
  form: Form,
  eol: string
): void {
  setProp(block, "DTSTART", timeLine("DTSTART", start, form), eol);
  const end = newDate(start.getTime() + length);
  // DTEND and DURATION may not both stand.
  setProp(block, "DURATION", null, eol);
  setProp(block, "DTEND", timeLine("DTEND", end, form), eol);
}

/**
 * One date or date-time moved by `by` (wall-clock ms). An instant (`Z`) is
 * moved on the series' wall clock, so a clock change between the two dates
 * does not shift it by an hour. Anything else (a `PT1H` period) is kept.
 */
function moveValue(value: string, by: number, zone: string): string {
  if (!/^\d{8}(T\d{6}Z?)?$/i.test(value)) return value;
  const utc = /Z$/i.test(value);
  const read = wallOfValue(value);
  const wall = utc ? wallClockAsUtc(read, zone) : read;
  const moved = newDate(wall.getTime() + by);
  if (!utc) return stamp(moved, /^\d{8}$/.test(value));
  return `${stamp(zonedWallToDate(moved, zone), false)}Z`;
}

/** EXDATE / RDATE / RECURRENCE-ID values moved along with their series. */
function shiftValues(
  block: Line[],
  name: string,
  by: number,
  zone: string,
  eol: string
) {
  for (const { at, prop } of ownProps(block)) {
    if (prop.name !== name) continue;
    // A list, each entry a value or a `start/end` period.
    const moved = prop.value
      .split(",")
      .map((entry) =>
        entry
          .split("/")
          .map((v) => moveValue(v, by, zone))
          .join("/")
      )
      .join(",");
    const text = [prop.name, ...prop.params].join(";") + `:${moved}`;
    block[at] = { raw: fold(text, eol), text };
  }
}

/** The rule's last date moves too, or the last occurrence would drop off. */
function shiftUntil(block: Line[], by: number, zone: string, eol: string) {
  const rule = find(block, "RRULE")?.prop.value;
  if (!rule) return;
  const moved = rule.replace(
    /UNTIL=([0-9TZ]+)/i,
    (_, until: string) => `UNTIL=${moveValue(until, by, zone)}`
  );
  if (moved !== rule) setProp(block, "RRULE", `RRULE:${moved}`, eol);
}

/* ---------- the change ---------- */

function applyText(
  block: Line[],
  name: "SUMMARY" | "DESCRIPTION" | "LOCATION",
  next: string | undefined,
  eol: string
): boolean {
  if (next === undefined) return false;
  const current = find(block, name)?.prop;
  const before = current ? unescapeText(current.value) : "";
  if (before === next.replace(/\r\n/g, "\n")) return false;
  if (!next) {
    setProp(block, name, null, eol);
    return true;
  }
  // ALTREP points at the old words.
  const params = (current?.params ?? []).filter(
    (p) => !p.toUpperCase().startsWith("ALTREP=")
  );
  setProp(
    block,
    name,
    `${[name, ...params].join(";")}:${escapeText(next)}`,
    eol
  );
  return true;
}

function touch(block: Line[], now: Date, eol: string): void {
  const sequence = Number(find(block, "SEQUENCE")?.prop.value ?? 0) || 0;
  const at = `${stamp(now, false)}Z`;
  setProp(block, "SEQUENCE", `SEQUENCE:${sequence + 1}`, eol);
  setProp(block, "LAST-MODIFIED", `LAST-MODIFIED:${at}`, eol);
  setProp(block, "DTSTAMP", `DTSTAMP:${at}`, eol);
}

interface Parsed {
  lines: Line[];
  eol: string;
  master: Range;
  events: Range[];
  userZone: string;
}

function read(ics: string, userTimeZone?: string): Parsed {
  const lines = splitLines(ics);
  const eol = ics.includes("\r\n") ? "\r\n" : "\n";
  const events = vevents(lines);
  const master = events.find(
    (r) => !find(lines.slice(r.begin, r.end + 1), "RECURRENCE-ID")
  );
  if (!master) throw new IcsRefusal("The event was not found on the server.");
  return { lines, eol, master, events, userZone: userTimeZone || "UTC" };
}

const block = (lines: Line[], r: Range) => lines.slice(r.begin, r.end + 1);
const join = (lines: Line[]) => lines.map((l) => l.raw).join("");

/** The override already written for this occurrence, if any. */
function overrideOf(parsed: Parsed, occurrence: Date): Range | undefined {
  return parsed.events.find((r) => {
    const id = find(block(parsed.lines, r), "RECURRENCE-ID")?.prop;
    if (!id) return false;
    const form = formOf(id);
    const at = instantOf(wallOfValue(id.value), form, parsed.userZone);
    return form.kind === "date"
      ? stamp(at, true) === formatInTimeZone(occurrence, "UTC", "yyyyMMdd")
      : at.getTime() === occurrence.getTime();
  });
}

/** One occurrence written out of its series: the master without its rule. */
function newOverride(parsed: Parsed, occurrence: Date): Line[] {
  const { eol, userZone } = parsed;
  const copy = block(parsed.lines, parsed.master);
  const { form, length } = timesOf(copy);
  for (const name of ["RRULE", "RDATE", "EXDATE", "EXRULE"])
    setProp(copy, name, null, eol);
  const wall = wallOf(occurrence, form, userZone);
  setProp(copy, "RECURRENCE-ID", timeLine("RECURRENCE-ID", wall, form), eol);
  writeTimes(copy, wall, length, form, eol);
  return copy;
}

/**
 * The object with the person's changes in it, or null when it already says
 * all of that (nothing is written then).
 */
export function patchEvent(
  ics: string,
  changes: IcsChanges,
  options: IcsPatchOptions
): string | null {
  const parsed = read(ics, options.userTimeZone);
  const { lines, eol, userZone } = parsed;
  const override = options.occurrence
    ? overrideOf(parsed, options.occurrence)
    : undefined;
  const range = options.occurrence ? override : parsed.master;
  const target = range
    ? block(lines, range)
    : newOverride(parsed, options.occurrence!);

  let changed = false;
  changed = applyText(target, "SUMMARY", changes.title, eol) || changed;
  changed =
    applyText(target, "DESCRIPTION", changes.description, eol) || changed;
  changed = applyText(target, "LOCATION", changes.location, eol) || changed;

  const series = !options.occurrence && !!find(target, "RRULE");
  let shift = 0;
  let seriesZone = userZone;
  if (changes.start || changes.end || changes.allDay !== undefined) {
    const { form, start, length } = timesOf(target);
    if (form.kind === "utc" && form.foreign)
      throw new IcsRefusal(
        "This event uses a time zone Needt cannot change. Move it in your calendar app."
      );
    const allDay = changes.allDay ?? form.kind === "date";
    const next: Form =
      allDay === (form.kind === "date")
        ? form
        : allDay
          ? { kind: "date" }
          : // No VTIMEZONE to go with a zone name: write the instant itself.
            { kind: "utc" };
    // Where the edited row stood and where the person put it.
    const from = (series && options.editedFrom) || null;
    const oldStart = from ? wallOf(from, form, userZone) : start;
    const newStart = changes.start
      ? wallOf(changes.start, next, userZone)
      : oldStart;
    const newLength = changes.end
      ? wallOf(changes.end, next, userZone).getTime() - newStart.getTime()
      : length;
    shift = newStart.getTime() - oldStart.getTime();
    if (shift !== 0 || newLength !== length || next.kind !== form.kind) {
      const moved = newDate(start.getTime() + shift);
      if (series && stamp(moved, true) !== stamp(start, true)) {
        const rule = find(target, "RRULE")!.prop.value;
        if (/(^|;)BY(DAY|MONTHDAY|YEARDAY|WEEKNO|MONTH|SETPOS)=/i.test(rule))
          throw new IcsRefusal(
            "Move one occurrence to another day, or change the repeat in your calendar app."
          );
      }
      writeTimes(target, moved, newLength, next, eol);
      if (series && shift !== 0) {
        seriesZone = zoneOf(form, userZone);
        shiftValues(target, "EXDATE", shift, seriesZone, eol);
        shiftValues(target, "RDATE", shift, seriesZone, eol);
        shiftUntil(target, shift, seriesZone, eol);
      }
      changed = true;
    }
  }

  if (!options.occurrence && changes.recurrenceRule !== undefined) {
    const before = find(target, "RRULE")?.prop.value ?? "";
    const rule = changes.recurrenceRule.replace(/^RRULE:/i, "");
    if (rule !== before) {
      setProp(target, "RRULE", rule ? `RRULE:${rule}` : null, eol);
      changed = true;
    }
  }

  if (!changed) return null;
  touch(target, options.now, eol);

  if (!range) {
    lines.splice(parsed.master.end + 1, 0, ...target);
    return join(lines);
  }
  // Overrides still point at their occurrence after the series moved.
  const others = series && shift !== 0 ? parsed.events : [];
  for (const other of [...others, range].sort((a, b) => b.begin - a.begin)) {
    if (other.begin === range.begin) {
      lines.splice(range.begin, range.end - range.begin + 1, ...target);
    } else {
      const moved = block(lines, other);
      shiftValues(moved, "RECURRENCE-ID", shift, seriesZone, eol);
      lines.splice(other.begin, other.end - other.begin + 1, ...moved);
    }
  }
  return join(lines);
}

/** The object with one occurrence taken out of its series. */
export function excludeOccurrence(
  ics: string,
  occurrence: Date,
  options: { now: Date; userTimeZone?: string }
): string {
  const parsed = read(ics, options.userTimeZone);
  const { lines, eol, userZone } = parsed;
  const master = block(lines, parsed.master);
  const { form } = timesOf(master);
  const text = timeLine("EXDATE", wallOf(occurrence, form, userZone), form);
  // A further EXDATE line: the ones already there stay as written.
  const nested = master.findIndex((l, i) => i > 0 && /^BEGIN:/i.test(l.text));
  master.splice(nested > 0 ? nested : master.length - 1, 0, {
    raw: fold(text, eol),
    text,
  });
  touch(master, options.now, eol);

  // An override of that occurrence would win over the EXDATE.
  const override = overrideOf(parsed, occurrence);
  const edits = [
    { range: parsed.master, next: master },
    ...(override ? [{ range: override, next: [] as Line[] }] : []),
  ].sort((a, b) => b.range.begin - a.range.begin);
  for (const { range, next } of edits)
    lines.splice(range.begin, range.end - range.begin + 1, ...next);
  return join(lines);
}
