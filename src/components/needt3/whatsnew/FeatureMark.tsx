import type { ComponentType } from "react";

import {
  LuBraces,
  LuHeadphones,
  LuLayoutGrid,
  LuLightbulb,
  LuMail,
  LuPlug,
  LuRefreshCw,
  LuRepeat,
  LuSparkles,
  LuSun,
  LuTriangleAlert,
} from "react-icons/lu";

import type { FeatureIcon } from "@/lib/whats-new/features";

import { BrandIcon } from "../brand";

const ICONS: Record<
  Exclude<FeatureIcon, `brand:${string}`>,
  ComponentType<{ size?: number }>
> = {
  repeat: LuRepeat,
  refresh: LuRefreshCw,
  sun: LuSun,
  bulb: LuLightbulb,
  plug: LuPlug,
  braces: LuBraces,
  grid: LuLayoutGrid,
  alert: LuTriangleAlert,
  mail: LuMail,
  sparkles: LuSparkles,
  headphones: LuHeadphones,
};

/**
 * The 30px plate at the start of a corner card: the feature's icon as a mark
 * on a 15% wash of the accent (a real brand tile for Telegram). `tone: risk`
 * is for what needs a decision.
 */
export function FeatureMark({
  icon,
  tone,
}: {
  icon: FeatureIcon;
  tone: "accent" | "risk";
}) {
  if (icon.startsWith("brand:")) {
    return (
      <span className="wn-plate is-brand" aria-hidden="true">
        <BrandIcon id="telegram" size={30} />
      </span>
    );
  }
  const Icon = ICONS[icon as keyof typeof ICONS] ?? LuSparkles;
  return (
    <span className="wn-plate" data-tone={tone} aria-hidden="true">
      <Icon size={15} />
    </span>
  );
}
