import type { QueryClient } from "@tanstack/react-query";

import type { V3Task, V3TaskPatch } from "./map";
import { type SeenBefore, seenBefore } from "./seen-before";

/**
 * Changes of one task made faster than the server answers (typing a title on a
 * slow network). The screen then shows what the person typed, not what the
 * server has, so the next change cannot take from it what it goes out against:
 * it would clash with the person's own change before it.
 */
interface Chain {
  /** Made and not answered yet, oldest first. */
  waiting: Map<SeenBefore, V3TaskPatch>;
  /**
   * What the server has in the fields of these changes, as far as this screen
   * knows: what it showed before the first of them, then the answer to the last
   * one sent.
   */
  stored: Record<string, unknown>;
}

const chains = new WeakMap<QueryClient, Map<string, Chain>>();

/** Registers a change, with what the screen showed when it was made. */
export function changeMade(
  qc: QueryClient,
  id: string,
  patch: V3TaskPatch,
  seen: SeenBefore
) {
  const ofClient = chains.get(qc) ?? new Map<string, Chain>();
  chains.set(qc, ofClient);
  const chain = ofClient.get(id) ?? { waiting: new Map(), stored: {} };
  ofClient.set(id, chain);
  chain.waiting.set(seen, patch);
  // A field that is already there shows an own change, not the server's value.
  chain.stored = { ...seen.still, ...seen.fields, ...chain.stored };
}

/** What a change goes out against, read when it is sent. */
export function seenWhenSent(
  qc: QueryClient,
  id: string,
  seen: SeenBefore
): SeenBefore {
  const stored = chains.get(qc)?.get(id)?.stored ?? {};
  const now = (fields: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [
        key,
        key in stored ? stored[key] : value,
      ])
    );
  return { ...seen, fields: now(seen.fields), still: now(seen.still) };
}

/**
 * A change is over. `row` is the task as it stands with it, null when it was
 * refused. Call it before the next one is sent.
 */
export function changeSettled(
  qc: QueryClient,
  id: string,
  seen: SeenBefore,
  row: V3Task | null
) {
  const ofClient = chains.get(qc);
  const chain = ofClient?.get(id);
  const patch = chain?.waiting.get(seen);
  if (!ofClient || !chain || !patch) return;
  chain.waiting.delete(seen);
  if (!chain.waiting.size) ofClient.delete(id);
  if (!row) return;
  const answered = seenBefore(row, patch, seen.zone).fields;
  // The tick of a repeat moves it to its next day.
  if ("done" in patch && row.repeat && "dueDate" in chain.stored)
    answered.dueDate = row.dueDate;
  Object.assign(chain.stored, answered);
}

/** The changes still on their way, oldest first. */
export const changesWaiting = (qc: QueryClient, id: string): V3TaskPatch[] => [
  ...(chains.get(qc)?.get(id)?.waiting.values() ?? []),
];
