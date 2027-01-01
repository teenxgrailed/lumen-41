"use client";

import { useState } from "react";

import { LuExternalLink, LuTrash2 } from "react-icons/lu";

import { clock, durLabel } from "@/lib/needt3/day";

import { PkButton, PkField, PkSheet } from "../kit";
import { PovFact, PovOpt, PovPickRow } from "./parts";
import { snack } from "./snack";
import type { EventFacts } from "./store";

/*
 * LOOK ONLY (waiting for the owner's yes): the phone's event sheet with its
 * fields. Nothing here is written to any calendar yet.
 */

const STARTS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
const LENGTHS = [15, 30, 45, 60, 90, 120];

export function EventEditSheet({
  open,
  onClose,
  event,
  onKeepPersonal,
}: {
  open: boolean;
  onClose: () => void;
  event: EventFacts;
  onKeepPersonal?: () => void;
}) {
  const e = event.edit!;
  const [title, setTitle] = useState(event.title);
  const [place, setPlace] = useState(e.location);
  const [at, setAt] = useState(e.at);
  const [len, setLen] = useState(e.minutes);
  const [fact, setFact] = useState<string | null>(null);
  const [scope, setScope] = useState<"save" | "delete" | null>(null);
  const toggle = (id: string) => () => setFact(fact === id ? null : id);
  const dirty =
    title !== event.title ||
    place !== e.location ||
    at !== e.at ||
    len !== e.minutes;

  const done = () => {
    if (e.recurring && dirty) return setScope("save");
    onClose();
  };
  const remove = () => {
    if (e.recurring) return setScope("delete");
    onClose();
    snack("Event deleted", () => {});
  };
  const pick = () => {
    const deleted = scope === "delete";
    setScope(null);
    onClose();
    snack(deleted ? "Event deleted" : "Event saved", () => {});
  };

  const google = e.openUrl ? (
    <PkButton
      kind="quiet"
      icon={<LuExternalLink size={18} />}
      onClick={() => window.open(e.openUrl!, "_blank", "noopener")}
      data-pov-event-open=""
    >
      Open in Google Calendar
    </PkButton>
  ) : null;

  return (
    <>
      <PkSheet
        open={open && !scope}
        onClose={onClose}
        title={e.readOnly ? event.title : "Event"}
        meta={event.meta ?? null}
        className="pov-event"
        footer={
          e.readOnly ? (
            <PkButton kind="primary" onClick={onClose}>
              Done
            </PkButton>
          ) : (
            <>
              <PkButton
                kind="quiet"
                icon={<LuTrash2 size={18} />}
                onClick={remove}
                data-pov-event-delete=""
              >
                Delete
              </PkButton>
              <PkButton kind="primary" onClick={done} data-pov-event-done="">
                Done
              </PkButton>
            </>
          )
        }
      >
        {e.readOnly ? (
          <>
            <dl className="pov-evfacts">
              {event.facts.map(([k, v]) => (
                <div key={k} className="pov-evfact">
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <p className="pov-hint">
              This calendar is read-only. Change the event where it comes from.
            </p>
            {google}
          </>
        ) : (
          <>
            <PkField
              id="pov-event-edit-title"
              value={title}
              onChange={setTitle}
              placeholder="Title"
              inputProps={{ "aria-label": "Title" }}
            />
            {at === null ? null : (
              <>
                <PovFact
                  id="starts"
                  label="Starts"
                  value={clock(at)}
                  open={fact === "starts"}
                  onToggle={toggle("starts")}
                >
                  {STARTS.map((h) => (
                    <PovOpt key={h} on={at === h} onClick={() => setAt(h)}>
                      {clock(h)}
                    </PovOpt>
                  ))}
                </PovFact>
                <PovFact
                  id="length"
                  label="Length"
                  value={durLabel(len)}
                  open={fact === "length"}
                  onToggle={toggle("length")}
                >
                  {LENGTHS.map((m) => (
                    <PovOpt key={m} on={len === m} onClick={() => setLen(m)}>
                      {durLabel(m)}
                    </PovOpt>
                  ))}
                </PovFact>
              </>
            )}
            <PkField
              id="pov-event-edit-place"
              value={place}
              onChange={setPlace}
              placeholder="Add a place"
              inputProps={{ "aria-label": "Place" }}
            />
            <dl className="pov-evfacts">
              {event.facts
                .filter(([k]) => k === "Calendar" || k === "Overlaps")
                .map(([k, v]) => (
                  <div key={k} className="pov-evfact">
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
            </dl>
            {google}
            {onKeepPersonal ? (
              <PkButton
                kind="quiet"
                onClick={onKeepPersonal}
                data-pov-personal=""
              >
                Keep as personal time
              </PkButton>
            ) : null}
          </>
        )}
      </PkSheet>
      <PkSheet
        open={open && !!scope}
        onClose={() => setScope(null)}
        title={
          scope === "delete" ? "Delete which events?" : "Change which events?"
        }
        meta={event.title}
        className="pov-pick"
      >
        {scope === "delete" ? (
          <p className="pov-hint">
            &quot;All events&quot; also deletes the past ones.
          </p>
        ) : null}
        <PovPickRow onClick={pick} data={{ "data-pov-scope": "one" }}>
          This event
        </PovPickRow>
        <PovPickRow onClick={pick} data={{ "data-pov-scope": "all" }}>
          All events
        </PovPickRow>
      </PkSheet>
    </>
  );
}
