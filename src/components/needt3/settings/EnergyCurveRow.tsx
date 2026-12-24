"use client";

import {
  ENERGY_CURVE_FEATURE,
  ENERGY_CURVE_OPTIONS,
  ENERGY_CURVE_TITLE,
  chronotypeFromKey,
  energyCurveLine,
  useEnergyCurve,
} from "@/lib/needt3/hooks/energy-curve";

import { useMark } from "./SettingsContext";
import { ProPill, SRow, SSelect } from "./kit";

const noop = () => undefined;

/** Your day → the chronotype choice. Not drawn while `energy_curve` is off. */
export function EnergyCurveRow({ handSet }: { handSet: boolean }) {
  const mark = useMark();
  const { state, saving, save } = useEnergyCurve();
  if (state.gate === "hidden") return null;
  const locked = state.gate === "locked";
  const value = state.gate === "on" ? (state.chronotype ?? "none") : "none";
  return (
    <SRow
      title={
        <>
          {ENERGY_CURVE_TITLE}{" "}
          <ProPill locked={locked} feature={ENERGY_CURVE_FEATURE} />
        </>
      }
      desc={energyCurveLine(state, handSet)}
    >
      <SSelect
        label={ENERGY_CURVE_TITLE}
        width={160}
        value={value}
        options={ENERGY_CURVE_OPTIONS}
        disabled={locked || saving}
        onChange={(v) =>
          void save(chronotypeFromKey(v))
            .then((saved) => saved && mark())
            .catch(noop)
        }
      />
    </SRow>
  );
}
