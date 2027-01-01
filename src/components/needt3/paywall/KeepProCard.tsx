"use client";

/* KEEP PRO: the upgrade window in the Focus window's shell (owner 01.01.27:
   "too blue, an odd window, not our style"). A quiet night sky carries only the
   title and the close button; everything else sits on plain cards: a Monthly /
   Yearly switch, the price, one ink button, the withdrawal box (Terms 5.5), a
   short list of what Pro includes, Lifetime as a small row while seats remain,
   one footer line. Both paywalls (desktop dialog, phone sheet) wear this one
   card; they bring the logic (`paywallCta`, checkout, trial) and pass it in.
   Nothing here is a literal price. */
import type { ReactNode } from "react";

import { LuCheck, LuX } from "react-icons/lu";

import { KEEP_PRO_FOOT, type PaywallPick } from "@/lib/needt3/paywall";
import { type PriceStrings, lifetimeLeftLine } from "@/lib/needt3/pricing";

import { Button, IconButton, Segmented, Surface, cx } from "../ds";
import { PxSky } from "../scenes/PxSky";

export interface KeepProCardProps {
  title: string;
  /** The one grey line under the title; null leaves it out. */
  line: string | null;
  /** The feature that asked, when a locked feature opened the card. */
  feature?: string | null;
  pick: PaywallPick;
  onPick: (pick: PaywallPick) => void;
  /** Which Pro cycle the switch shows while Lifetime is picked. */
  cycle: "monthly" | "annual";
  prices: PriceStrings;
  lifetimeLeft: number | null | undefined;
  /** Lifetime seats remain (the server's count; unknown counts as open). */
  lifetimeOpen: boolean;
  items: ReadonlyArray<string>;
  cta: {
    label: string;
    disabled: boolean;
    onClick: () => void;
    /** Under the button: why it is off, or a short note. */
    sub: string | null;
    /** The renewal terms (legal), small and grey. */
    terms: string | null;
  };
  /** The withdrawal box, when the button goes to checkout. */
  waiver?: ReactNode;
  /** Offline / error line. */
  status?: ReactNode;
  onClose?: () => void;
  closeLabel?: string;
  /** Inside the phone sheet: no shell of its own, and the touch sizes. */
  phone?: boolean;
}

export function KeepProCard({
  title,
  line,
  feature = null,
  pick,
  onPick,
  cycle,
  prices: D,
  lifetimeLeft,
  lifetimeOpen,
  items,
  cta,
  waiver,
  status,
  onClose,
  closeLabel = "Close",
  phone = false,
}: KeepProCardProps) {
  const life = pick === "lifetime";
  const price = life ? D.lifetime : cycle === "monthly" ? D.monthly : D.yearly;
  const per = life ? "once" : cycle === "monthly" ? "/ month" : "/ year";
  const sub = life
    ? "One payment"
    : cycle === "monthly"
      ? "Cancel any time"
      : `${D.yearlyPerMonth} / month · save ${D.saveAmount}`;
  return (
    <div
      className={cx("kp-card", phone && "is-phone")}
      role="dialog"
      aria-label={title}
    >
      <div className="kp-night">
        <PxSky variant="a" mood="night" dark interactive={false} />
        <header className="kp-head">
          <div className="kp-head-text">
            <h2 className="px-display kp-title">{title}</h2>
            {feature ? (
              <p className="kp-line" data-pw-feature={feature}>
                {feature} is part of Pro
              </p>
            ) : line ? (
              <p className="kp-line">{line}</p>
            ) : null}
          </div>
          {onClose ? (
            <IconButton
              className="kp-close"
              label={closeLabel}
              icon={<LuX aria-hidden="true" />}
              data-pw-close=""
              onClick={onClose}
            />
          ) : null}
        </header>
      </div>
      <div className="kp-body">
        <Surface pad="md">
        <Segmented
          aria-label="Billing"
          fill
          size={phone ? "md" : "sm"}
          value={life ? "" : cycle}
          onChange={(v) => onPick(v as "monthly" | "annual")}
          items={[
            { value: "monthly", label: "Monthly" },
            {
              value: "annual",
              label: (
                <>
                  Yearly
                  <span className="kp-save" data-pw-save="">
                    −{D.savePct}%
                  </span>
                </>
              ),
            },
          ]}
        />
        <div className="kp-price">
          <b data-pw-price={life ? "lifetime" : cycle}>{price}</b>
          <span>{per}</span>
        </div>
        <p className="kp-sub">{sub}</p>
        {status}
        {waiver}
        <Button
          variant="primary"
          size={phone ? "lg" : "md"}
          block
          className="kp-cta"
          data-pw-cta={pick}
          disabled={cta.disabled}
          onClick={cta.onClick}
        >
          {cta.label}
        </Button>
        {cta.sub ? (
          <p className="kp-note" data-pw-cta-sub="">
            {cta.sub}
          </p>
        ) : null}
        {cta.terms ? (
          <p className="kp-note" data-pw-terms="">
            {cta.terms}
          </p>
        ) : null}
        </Surface>
        <Surface pad="md">
        <ul className="kp-list">
          {items.map((t) => (
            <li key={t}>
              <LuCheck size={13} aria-hidden="true" />
              <span>{t}</span>
            </li>
          ))}
        </ul>
        </Surface>
        {lifetimeOpen ? (
          <button
            type="button"
            className="kp-life"
            data-pw-plan="lifetime"
            aria-pressed={life}
            onClick={() => onPick("lifetime")}
          >
            <span>
              Lifetime <i>{D.lifetime}</i>
            </span>
            <span data-pw-left="">
              {lifetimeLeftLine(lifetimeLeft, D.lifetimeCap)}
            </span>
          </button>
        ) : null}
        <p className="kp-foot" data-pw-foot="">
          {KEEP_PRO_FOOT}
        </p>
      </div>
    </div>
  );
}
