/*
 * "All events": a series moves by the difference between where the edited
 * occurrence stood and where the person put it. Its start is not moved onto
 * that occurrence's date, so the earlier occurrences stay.
 *
 * All Dates here are wall clocks of the series' zone held in UTC fields.
 */

/** A change that is not guessed at; the message is for the person. */
export class EventChangeRefusal extends Error {}

export interface Span {
  start: Date;
  end: Date;
}

const day = (date: Date) => date.toISOString().slice(0, 10);

/**
 * The series' first occurrence after the change, or null when the time did not
 * change. `anyDay` false: a move to another date is refused (a rule tied to
 * weekdays or dates would no longer match).
 */
export function shiftSeries(
  series: Span,
  edited: Span,
  put: Partial<Span>,
  anyDay: boolean
): Span | null {
  const start = put.start ?? edited.start;
  const end = put.end ?? edited.end;
  const shift = start.getTime() - edited.start.getTime();
  const length = end.getTime() - start.getTime();
  if (shift === 0 && length === edited.end.getTime() - edited.start.getTime()) {
    return null;
  }
  const moved = new Date(series.start.getTime() + shift);
  if (!anyDay && day(moved) !== day(series.start)) {
    throw new EventChangeRefusal(
      "Move one occurrence to another day, or change the repeat in your calendar app."
    );
  }
  return { start: moved, end: new Date(moved.getTime() + length) };
}
