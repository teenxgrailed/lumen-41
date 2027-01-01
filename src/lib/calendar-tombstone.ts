/**
 * `syncStatus` of an event the sync archived because the provider no longer
 * returned it. Unlike an event the person deleted (archived with any other
 * status), it is restored when a later sync finds it again.
 */
export const REMOVED_UPSTREAM = "REMOVED_UPSTREAM";

/** A local deletion the sync must not undo. */
export function isTombstone(
  existing: { archivedAt: Date | null; syncStatus?: string | null } | null
): boolean {
  return !!existing?.archivedAt && existing.syncStatus !== REMOVED_UPSTREAM;
}
