"use client";

import { LuX } from "react-icons/lu";

import { featureBySlug } from "@/lib/whats-new/features";

import { FeatureMark } from "./FeatureMark";

export interface FeatureNoticeProps {
  slug: string;
  /** Shown while it plays its entrance and its exit. */
  open: boolean;
  onAct: () => void;
  onDismiss: () => void;
}

/**
 * The same news as a card in the corner, with no dim: a plate, a title and a
 * line, one button that does the thing, and a close. It is the island's row
 * (376 wide, 54 high) drawn by the popup host so it works on the phone too,
 * where there is no island. It stays until it is answered.
 */
export function FeatureNotice({
  slug,
  open,
  onAct,
  onDismiss,
}: FeatureNoticeProps) {
  const feature = featureBySlug(slug);
  if (!feature) return null;
  const n = feature.notification;
  return (
    <aside
      className="wn-notice"
      role="status"
      aria-label={n.title}
      data-pp="feature-notice"
      data-assistant-avoid
      data-leaving={open ? undefined : ""}
    >
      <div className="wn-notice-row">
        <FeatureMark icon={n.icon} tone={n.tone} />
        <span className="wn-notice-text">
          <span className="wn-notice-t">{n.title}</span>
          <span className="wn-notice-l">{n.note}</span>
        </span>
        <button
          type="button"
          className="wn-notice-act nx-press"
          onClick={onAct}
        >
          {n.action}
        </button>
        <button
          type="button"
          className="wn-notice-x nx-press"
          aria-label="Dismiss"
          onClick={onDismiss}
        >
          <LuX size={13} />
        </button>
      </div>
    </aside>
  );
}
