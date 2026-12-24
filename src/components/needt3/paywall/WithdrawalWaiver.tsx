"use client";

import { useEffect, useRef } from "react";

import { WITHDRAWAL_WAIVER_TERMS_HREF } from "@/lib/billing/withdrawal-waiver";

/**
 * The box every paid checkout asks first (Terms 5.5, see
 * src/lib/billing/withdrawal-waiver.ts): "Start Pro now. I understand the
 * statutory withdrawal right ends once it starts. Our 14-day refund still
 * applies." Unchecked on every open, and no checkout starts until it is ticked.
 * A buy button pressed without it raises `nudge`: the box takes focus and says
 * what is missing (a greyed-out button said nothing). Worn like the
 * sign-up age box (`.auth-age`: 12px, the tick is ink, never the accent).
 */
export function WithdrawalWaiver({
  checked,
  onChange,
  product = "Pro",
  className = "auth-age",
  nudge = 0,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  /** What starts: "Pro", "Lifetime", or "my plan" where several are offered. */
  product?: string;
  className?: string;
  /** How many times a buy button was pressed with the box empty. */
  nudge?: number;
}) {
  const box = useRef<HTMLInputElement>(null);
  const missing = nudge > 0 && !checked;
  useEffect(() => {
    if (nudge <= 0) return;
    box.current?.focus();
    box.current?.scrollIntoView?.({ block: "nearest" });
  }, [nudge]);
  return (
    <label className={className} data-withdrawal-waiver="">
      <input
        ref={box}
        aria-invalid={missing || undefined}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        Start {product} now. I understand the statutory withdrawal right ends
        once it starts. Our 14-day refund still applies.{" "}
        <a href={WITHDRAWAL_WAIVER_TERMS_HREF} target="_blank" rel="noreferrer">
          Terms
        </a>
        {missing ? (
          <strong
            role="alert"
            data-waiver-missing=""
            style={{ display: "block", color: "var(--destructive)" }}
          >
            Tick this box to continue.
          </strong>
        ) : null}
      </span>
    </label>
  );
}
