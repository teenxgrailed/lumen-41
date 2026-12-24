"use client";

/**
 * Settings, Your day: the chronotype choice (`energy_curve`, Pro) over
 * `/api/energy/profile`. The route is the gate: 404 while the flag is off (the
 * row is not drawn), 403 on Free (the row is locked).
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
  type Chronotype,
  chronotypeCurve,
  isChronotype,
} from "@/lib/needt3/chronotype";
import {
  ENERGY_PRESETS,
  energyFromKey,
  energyKey,
  energyOptions,
  highEnergyHours,
} from "@/lib/needt3/energy";
import { qk } from "@/lib/needt3/query-keys";

import { ApiError, fetchJson, sendJson, useUndoableMutation } from "./core";

export type EnergyCurveState =
  | { gate: "hidden" }
  | { gate: "locked" }
  | { gate: "on"; chronotype: Chronotype | null };

const URL = "/api/energy/profile";
const KEY = qk.energyCurve();

export async function readEnergyCurve(): Promise<EnergyCurveState> {
  try {
    const body = await fetchJson<{ chronotype: unknown }>(URL);
    return {
      gate: "on",
      chronotype: isChronotype(body.chronotype) ? body.chronotype : null,
    };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404)
      return { gate: "hidden" };
    if (error instanceof ApiError && error.status === 403)
      return { gate: "locked" };
    throw error;
  }
}

/** "hidden" until the read lands, so the row never flashes in. */
export function useEnergyCurve() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: KEY,
    queryFn: readEnergyCurve,
    // Read again on each visit: the plan may have changed since.
    staleTime: 0,
  });
  const save = useUndoableMutation<Chronotype | null, unknown>({
    scope: KEY,
    label: "save that choice",
    optimistic: (client, chronotype) =>
      client.setQueryData<EnergyCurveState>(KEY, { gate: "on", chronotype }),
    request: (chronotype) =>
      chronotype
        ? sendJson(URL, "PUT", { chronotype })
        : sendJson(URL, "DELETE"),
  });
  return {
    state: query.data ?? ({ gate: "hidden" } as const),
    saving: save.isPending,
    /** False when there was nothing to write. */
    save: async (chronotype: Chronotype | null) => {
      const current = qc.getQueryData<EnergyCurveState>(KEY);
      if (current?.gate !== "on" || current.chronotype === chronotype)
        return false;
      await save.mutateAsync(chronotype);
      return true;
    },
  };
}

/* ---------- the High-energy hours row beside it ---------- */

const UNSET = "unset";

type SavedHours =
  | { highEnergyStart?: number | null; highEnergyEnd?: number | null }
  | null
  | undefined;

export const hasHandHours = (saved: SavedHours) =>
  saved?.highEnergyStart != null && saved?.highEnergyEnd != null;

/**
 * What "High-energy hours" shows. Once a chronotype is chosen, hours set by
 * hand override it, so the row has to tell "nothing saved" apart from the
 * morning default and offer the way back to it. Without a choice it is the
 * row it always was.
 */
export function highEnergyChoice(
  saved: SavedHours,
  chosen: boolean
): { value: string; options: readonly (readonly [string, string])[] } {
  const hours = highEnergyHours(saved);
  if (!chosen)
    return { value: energyKey(hours), options: energyOptions(hours) };
  const byHand = hasHandHours(saved);
  return {
    value: byHand ? energyKey(hours) : UNSET,
    options: [
      [UNSET, "Not set"],
      ...(byHand ? energyOptions(hours) : ENERGY_PRESETS),
    ],
  };
}

/** The columns a picked option writes, or null for an unknown one. */
export function highEnergyColumns(key: string) {
  return key === UNSET
    ? { highEnergyStart: null, highEnergyEnd: null }
    : energyFromKey(key);
}

/** A chronotype is saved and this account may use it. */
export function useHasChronotype(): boolean {
  const { state } = useEnergyCurve();
  return state.gate === "on" && state.chronotype !== null;
}

/* ---------- words ---------- */

export const ENERGY_CURVE_TITLE = "Morning or night person";
/** What the paywall sheet says it is unlocking. */
export const ENERGY_CURVE_FEATURE = "the energy curve";

export type EnergyCurveKey = Chronotype | "none";

export const ENERGY_CURVE_OPTIONS: readonly (readonly [
  EnergyCurveKey,
  string,
])[] = [
  ["none", "Not set"],
  ["lark", "Morning person"],
  ["neutral", "In between"],
  ["owl", "Night owl"],
];

export const chronotypeFromKey = (key: string): Chronotype | null =>
  isChronotype(key) ? key : null;

const two = (n: number) => String(n).padStart(2, "0");

/** The one line under the title. `handSet` = high-energy hours saved. */
export function energyCurveLine(
  state: Exclude<EnergyCurveState, { gate: "hidden" }>,
  handSet: boolean
): string {
  if (state.gate === "locked")
    return "Plans heavy tasks for your best hours. Part of Pro.";
  if (handSet) return "Your own high-energy hours win, so this is not used.";
  const best =
    state.chronotype &&
    chronotypeCurve(state.chronotype).find((b) => b.energy === "high");
  return best
    ? `Heavy tasks lean to ${two(best.start)}\u2013${two(best.end)}, within working hours.`
    : "Heavy tasks lean to the hours that suit you.";
}
