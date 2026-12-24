/**
 * Soft preference from the person's chronotype (`energy_curve`, Pro). Pure:
 * the chronotype is loaded once per run by `loadSchedulingChronotype`, which
 * answers null when the flag is off, the plan is Free, nothing is picked or
 * high-energy hours are set by hand.
 *
 * It only moves a block to a later time on the day it was already going to be
 * on. It never changes the day, never leaves work hours, never blocks.
 */
import { formatInTimeZone, fromZonedTime } from "@/lib/date-utils";
import {
  type Chronotype,
  chronotypeCurve,
  chronotypeEnergy,
} from "@/lib/needt3/chronotype";

import type { EnergyLevel } from "@/types/scheduling";

interface Slot {
  start: Date;
  end: Date;
}

/** The energy a task asks for. MEDIUM is the default: no preference. */
function wantedEnergy(required: "LOW" | "MEDIUM" | "HIGH"): EnergyLevel | null {
  if (required === "HIGH") return "high";
  if (required === "LOW") return "low";
  return null;
}

export function leanTowardEnergy(input: {
  firstFit: Slot;
  energyRequired: "LOW" | "MEDIUM" | "HIGH";
  chronotype: Chronotype;
  timeZone: string;
  /** Nothing may start before this. */
  cursor: Date;
  /** First free slot at or after `earliest`, under the engine's own rules. */
  search: (earliest: Date) => Slot | null;
}): Slot {
  const { firstFit, chronotype, timeZone, cursor, search } = input;
  const wanted = wantedEnergy(input.energyRequired);
  if (!wanted) return firstFit;

  const hour = Number(formatInTimeZone(firstFit.start, timeZone, "H"));
  if (chronotypeEnergy(hour, chronotype) === wanted) return firstFit;

  const dayKey = formatInTimeZone(firstFit.start, timeZone, "yyyy-MM-dd");
  const at = (h: number) =>
    fromZonedTime(`${dayKey}T${String(h).padStart(2, "0")}:00:00`, timeZone);

  for (const band of chronotypeCurve(chronotype)) {
    if (band.energy !== wanted) continue;
    const from = at(band.start);
    const slot = search(from > cursor ? from : cursor);
    if (slot && slot.start < at(band.end)) return slot;
  }
  return firstFit;
}
