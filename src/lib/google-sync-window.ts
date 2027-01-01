import type { CalendarSyncWindow } from "@/lib/calendar-sync-window";
import { isTombstone } from "@/lib/calendar-tombstone";
import { addDays, newDate, newDateFromYMD } from "@/lib/date-utils";

const DAYS_EACH_WAY = 366;
/** What Google is asked for: a year back and a year ahead of now. */
export function getGoogleSyncWindow(reference = newDate()): CalendarSyncWindow {
  return {
    timeMin: addDays(reference, -DAYS_EACH_WAY),
    timeMax: addDays(reference, DAYS_EACH_WAY),
  };
}

type StoredEvent = {
  archivedAt: Date | null;
  syncStatus?: string | null;
  start: Date;
  end: Date;
};

/** From here on every row the sync archives is marked. */
const MARKED_SINCE = newDate("2027-01-03T00:00:00Z");

/**
 * Until January 2027 the sync asked for one calendar year and archived every
 * row outside it, with no mark. Such a row lies outside the year it was
 * archived in; it was hidden by the sync, not deleted by the person.
 */
function hiddenByYearWindow({ archivedAt, start, end }: StoredEvent): boolean {
  if (!archivedAt || archivedAt >= MARKED_SINCE) return false;
  const year = archivedAt.getFullYear();
  return (
    end <= newDateFromYMD(year, 0, 1) || start >= newDateFromYMD(year + 1, 0, 1)
  );
}

/** Archived by the person: Google still having it must not bring it back. */
export function staysArchived(existing: StoredEvent): boolean {
  return isTombstone(existing) && !hiddenByYearWindow(existing);
}
