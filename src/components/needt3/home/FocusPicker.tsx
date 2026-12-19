"use client";

import { type ReactElement, useEffect, useMemo, useRef, useState } from "react";

import { FiArrowDown, FiArrowUp, FiCheck } from "react-icons/fi";

import {
  DAY_FOCUS_MAX_PROJECTS,
  type FocusDay,
  type FocusKind,
  type FocusProject,
  type FocusRotation,
} from "@/lib/needt3/day-focus";
import { notify } from "@/lib/notifications";

import { Button, IconButton, Segmented, Sheet } from "../ds";
import { FocusMark } from "./FocusMark";
import {
  moveDraft,
  rotationKey,
  sameIds,
  shortDate,
  toggleDraft,
  weekdayName,
  weekdayShort,
} from "./week-project-model";

export interface PickerChoice {
  kind: FocusKind;
  projects: FocusProject[];
  /** Planned only: write the weekday's rotation too (null = leave it). */
  repeat: boolean | null;
}

/**
 * Set the focus of one day: a checkbox row per project (at most three), the
 * order of the ticks is the order of the marks, "Repeat every <weekday>" for
 * the plan. A phone gets a bottom sheet, the desktop a popover on the day.
 * The choice is committed once, when it closes with a change.
 */
export function FocusPicker({
  open,
  phone,
  day,
  today,
  initialKind,
  projects,
  rotation,
  anchor,
  onCommit,
  onClose,
}: {
  open: boolean;
  phone: boolean;
  day: FocusDay;
  today: string;
  initialKind: FocusKind;
  /** The projects a person can pick (active ones). */
  projects: readonly FocusProject[];
  rotation: FocusRotation | undefined;
  anchor?: ReactElement;
  onCommit: (choice: PickerChoice) => void;
  onClose: () => void;
}) {
  const future = day.date > today;
  const [kind, setKind] = useState<FocusKind>(future ? "planned" : initialKind);
  const listOf = (k: FocusKind, d: FocusDay) =>
    k === "planned" ? d.planned.map((x) => x.project) : d.worked;
  const [draft, setDraft] = useState<FocusProject[]>(() => listOf(kind, day));
  const key = rotationKey(day.date);
  const rotated = (rotation?.[key] ?? []).length > 0;
  const [repeat, setRepeat] = useState<boolean>(rotated);
  const start = useRef({ ids: draft.map((p) => p.id), repeat: rotated });

  // a fresh open starts from the day as it is now
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      const k = future ? "planned" : initialKind;
      const list = listOf(k, day);
      setKind(k);
      setDraft(list);
      setRepeat(rotated);
      start.current = { ids: list.map((p) => p.id), repeat: rotated };
    }
    wasOpen.current = open;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pool = useMemo(() => {
    const seen = new Set(projects.map((p) => p.id));
    // a project already on the day stays listed even when it left the active list
    return [...projects, ...draft.filter((p) => !seen.has(p.id))];
  }, [projects, draft]);

  const draftIds = draft.map((p) => p.id);
  const changed =
    !sameIds(draftIds, start.current.ids) ||
    (kind === "planned" && repeat !== start.current.repeat);

  const finish = () => {
    if (changed)
      onCommit({
        kind,
        projects: draft,
        repeat:
          kind === "planned" && repeat !== start.current.repeat ? repeat : null,
      });
    onClose();
  };

  const switchKind = (next: string) => {
    const k = next as FocusKind;
    setKind(k);
    setDraft(listOf(k, day));
    start.current = { ...start.current, ids: listOf(k, day).map((p) => p.id) };
  };

  const toggle = (p: FocusProject) => {
    const r = toggleDraft(draftIds, p.id);
    if (!r.ok) {
      notify.info(`Up to ${DAY_FOCUS_MAX_PROJECTS} projects a day.`);
      return;
    }
    setDraft(r.ids.map((id) => pool.find((x) => x.id === id) ?? p));
  };

  const body = (
    <div className="wkp" data-phone={phone || undefined}>
      {phone ? (
        <p className="wkp-line">
          {kind === "worked"
            ? "What you actually worked on. Pick as many projects as you like."
            : "What you plan to work on. Up to three projects."}
        </p>
      ) : null}
      {!future ? (
        <Segmented
          aria-label="Kind of focus"
          items={[
            { value: "worked", label: "Worked on" },
            { value: "planned", label: "Planned" },
          ]}
          value={kind}
          onChange={switchKind}
          size={phone ? "md" : "sm"}
          fill
        />
      ) : null}
      <div className="wkp-rows" role="group" aria-label="Projects">
        {pool.length === 0 ? (
          <p className="wkp-empty">No projects yet.</p>
        ) : (
          pool.map((p) => {
            const at = draftIds.indexOf(p.id);
            const on = at >= 0;
            return (
              <div className="wkp-row" key={p.id} data-on={on || undefined}>
                <button
                  type="button"
                  className="wkp-pick"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => toggle(p)}
                >
                  <FocusMark
                    project={p}
                    kind={kind === "planned" ? "planned" : "worked"}
                  />
                  <span className="wkp-name">{p.name}</span>
                  <span className="wkp-cbx" data-on={on || undefined}>
                    {on ? <FiCheck size={12} aria-hidden /> : null}
                  </span>
                </button>
                {on && draft.length > 1 ? (
                  <span className="wkp-order">
                    <IconButton
                      label={`Move ${p.name} earlier`}
                      icon={<FiArrowUp size={14} />}
                      disabled={at === 0}
                      onClick={() =>
                        setDraft(
                          moveDraft(draftIds, p.id, -1).map(
                            (id) => pool.find((x) => x.id === id) ?? p
                          )
                        )
                      }
                    />
                    <IconButton
                      label={`Move ${p.name} later`}
                      icon={<FiArrowDown size={14} />}
                      disabled={at === draft.length - 1}
                      onClick={() =>
                        setDraft(
                          moveDraft(draftIds, p.id, 1).map(
                            (id) => pool.find((x) => x.id === id) ?? p
                          )
                        )
                      }
                    />
                  </span>
                ) : null}
              </div>
            );
          })
        )}
      </div>
      {kind === "planned" ? (
        <button
          type="button"
          className="wkp-repeat"
          role="checkbox"
          aria-checked={repeat}
          onClick={() => setRepeat((v) => !v)}
        >
          <span className="wkp-cbx" data-on={repeat || undefined}>
            {repeat ? <FiCheck size={12} aria-hidden /> : null}
          </span>
          <span>Repeat every {weekdayName(day.date)}</span>
        </button>
      ) : null}
      {!phone ? (
        <div className="wkp-foot">
          <Button variant="secondary" onClick={finish}>
            Done
          </Button>
        </div>
      ) : null}
    </div>
  );

  return (
    <Sheet
      open={open}
      onClose={finish}
      variant={phone ? "bottom" : "anchored"}
      label="Set focus"
      anchor={anchor}
      title={`${weekdayShort(day.date)} ${shortDate(day.date)}`}
      footer={
        phone ? (
          <Button variant="primary" size="lg" block onClick={finish}>
            Done
          </Button>
        ) : undefined
      }
      className="wkp-sheet"
    >
      {body}
    </Sheet>
  );
}
