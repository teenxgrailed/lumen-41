"use client";

import {
  ENERGY_CURVE_FEATURE,
  ENERGY_CURVE_OPTIONS,
  ENERGY_CURVE_TITLE,
  chronotypeFromKey,
  energyCurveLine,
  useEnergyCurve,
} from "@/lib/needt3/hooks/energy-curve";

import { useMark } from "../../settings/SettingsContext";
import { PsPick, PsProTag, PsRow, usePs } from "./parts";

const noop = () => undefined;

/** The desktop's chronotype row on the phone: the same hook and words. */
export function PhoneEnergyCurveRow({ handSet }: { handSet: boolean }) {
  const mark = useMark();
  const { upgrade } = usePs();
  const { state, saving, save } = useEnergyCurve();
  if (state.gate === "hidden") return null;
  if (state.gate === "locked")
    return (
      <PsRow
        title={
          <span className="ps-title-pro">
            {ENERGY_CURVE_TITLE}
            <PsProTag locked />
          </span>
        }
        desc={energyCurveLine(state, handSet)}
        onOpen={() => upgrade(ENERGY_CURVE_FEATURE)}
        data={{ "data-ps-energy-curve": "locked" }}
      />
    );
  return (
    <PsPick
      title={ENERGY_CURVE_TITLE}
      desc={energyCurveLine(state, handSet)}
      value={state.chronotype ?? "none"}
      options={ENERGY_CURVE_OPTIONS}
      disabled={saving}
      onChange={(v) =>
        void save(chronotypeFromKey(v))
          .then((saved) => saved && mark())
          .catch(noop)
      }
      data={{ "data-ps-energy-curve": "on" }}
    />
  );
}
