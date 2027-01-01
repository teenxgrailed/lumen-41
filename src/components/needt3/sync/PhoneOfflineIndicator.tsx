"use client";

import { StGlyph } from "../states/StGlyph";
import { useSyncSource } from "./sync-source";
import { useHeldInTab } from "./useMutationHealth";
import { useOnline } from "./useOnline";

/**
 * The offline signal on the phone: nothing while online, a quiet pill in the
 * page flow above the title while offline (nothing is fixed at the top). When
 * a change is held only by the open page it says to keep Needt open. It needs
 * no provider, so any screen can carry it. An open document or board
 * says "Offline — changes kept" through its own SyncStatus instead, so the two
 * never show together.
 */
export function PhoneOfflineIndicator() {
  const online = useOnline();
  const editing = useSyncSource() !== null;
  const held = useHeldInTab();
  if (online || editing) return null;
  return (
    <span className="st-offline-row is-phone" role="status">
      <span className="st-offline" data-st-offline="">
        <StGlyph name="cloud-off" size={14} />
        <span>offline{held ? " · keep Needt open" : ""}</span>
      </span>
    </span>
  );
}
