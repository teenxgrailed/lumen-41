"use client";

import { useEffect, useId, useRef, useState } from "react";

import { newDate } from "@/lib/date-utils";
import {
  REMIND_CHOICES,
  REMIND_DAYS,
  REMIND_LABEL,
  type RemindChoice,
  featureBySlug,
} from "@/lib/whats-new/features";

import { PopupShell, rise } from "../popups/PopupShell";
import { FEATURE_ART } from "./art";

const DAY_MS = 24 * 60 * 60 * 1000;
const dayLabel = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
});

export interface FeaturePopupProps {
  open: boolean;
  slug: string;
  title: string;
  line: string;
  /** The light button's label ("Later", "Not now"). */
  secondary: string;
  primaryLabel: string;
  onPrimary: () => void;
  /** The light dismiss: Escape, the scrim, a drag down on the phone. */
  onDismiss: () => void;
  onRemind: (choice: RemindChoice) => void;
  onMute: () => void;
  /** Opens with the "Remind me" menu already up (shots, the popups lab). */
  menuOpen?: boolean;
}

/**
 * A feature pop-up: its picture, "New feature", a title, one line, and two
 * buttons. The ink one does the thing (deep link or action); the light one
 * opens "Remind me" (Tomorrow, In 3 days, Next week, Don't remind me). A desktop
 * card is 440 wide, centred; on a phone the same is a bottom sheet with the
 * buttons stacked. Escape and the scrim dismiss the way "Later" would not: they
 * only skip, they never snooze.
 */
export function FeaturePopup({
  open,
  slug,
  title,
  line,
  secondary,
  primaryLabel,
  onPrimary,
  onDismiss,
  onRemind,
  onMute,
  menuOpen = false,
}: FeaturePopupProps) {
  const [menu, setMenu] = useState(menuOpen);
  const menuId = useId();
  const more = useRef<HTMLSpanElement>(null);
  const Art = FEATURE_ART[slug];

  // Click outside the menu closes it, and so does Escape (without closing the
  // dialog under it).
  useEffect(() => {
    if (!menu) return;
    const first = more.current?.querySelector<HTMLElement>('[role="menuitem"]');
    first?.focus({ preventScroll: true });
    const away = (event: PointerEvent) => {
      if (!more.current?.contains(event.target as Node)) setMenu(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      setMenu(false);
      more.current?.querySelector<HTMLElement>("[aria-haspopup]")?.focus();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [menu]);

  const now = newDate();
  return (
    <PopupShell
      open={open}
      onClose={onDismiss}
      title={title}
      size="stack"
      name={`feature-${slug}`}
      art={Art ? <Art /> : null}
      actions={
        <>
          <button
            type="button"
            className="pp-btn pp-fp-act pp-fp-ink nx-press"
            onClick={onPrimary}
          >
            {primaryLabel}
          </button>
          <span className="pp-fp-more" ref={more}>
            <button
              type="button"
              className="pp-btn pp-fp-act pp-fp-grey nx-press"
              aria-haspopup="menu"
              aria-expanded={menu}
              aria-controls={menu ? menuId : undefined}
              onClick={() => setMenu((v) => !v)}
            >
              {secondary}
            </button>
            {menu ? (
              <div
                className="pp-fp-menu"
                id={menuId}
                role="menu"
                aria-label="Remind me"
              >
                <div className="pp-fp-menu-h">Remind me</div>
                {REMIND_CHOICES.map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    role="menuitem"
                    className="pp-fp-menu-i"
                    onClick={() => onRemind(choice)}
                  >
                    <span>{REMIND_LABEL[choice]}</span>
                    <em>
                      {dayLabel.format(
                        newDate(now.getTime() + REMIND_DAYS[choice] * DAY_MS)
                      )}
                    </em>
                  </button>
                ))}
                <div className="pp-fp-menu-sep" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  className="pp-fp-menu-i is-quiet"
                  onClick={onMute}
                >
                  <span>Don&apos;t remind me</span>
                </button>
              </div>
            ) : null}
          </span>
        </>
      }
    >
      <p className="pp-fp-label pp-rise" style={rise(0)}>
        <span className="pp-fp-dot" aria-hidden="true" />
        New feature
      </p>
      <h2 className="pp-fp-title pp-rise" style={rise(1)}>
        {title}
      </h2>
      <p className="pp-fp-line pp-rise" style={rise(2)}>
        {line}
      </p>
    </PopupShell>
  );
}

/** The feature a view names, for the lab and the host. */
export function featureFor(slug: string) {
  return featureBySlug(slug);
}
