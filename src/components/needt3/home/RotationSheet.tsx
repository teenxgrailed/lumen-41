"use client";

import { type ReactElement, useState } from "react";

import { FiCheck } from "react-icons/fi";

import {
  DAY_FOCUS_MAX_PROJECTS,
  type FocusProject,
  type FocusRotation,
} from "@/lib/needt3/day-focus";
import { notify } from "@/lib/notifications";

import { Button, Sheet } from "../ds";
import { FocusCluster, FocusMark } from "./FocusMark";

const WEEKDAYS = [
  ["1", "Monday"],
  ["2", "Tuesday"],
  ["3", "Wednesday"],
  ["4", "Thursday"],
  ["5", "Friday"],
  ["6", "Saturday"],
  ["7", "Sunday"],
] as const;

/**
 * The weekly rotation: the projects a weekday repeats, which the plan fills
 * in for days nobody set by hand. One row per weekday; a row opens to its
 * project checkboxes (at most three) and every tick is saved at once.
 */
export function RotationSheet({
  open,
  phone,
  rotation,
  projects,
  trigger,
  onClose,
  onChange,
}: {
  open: boolean;
  phone: boolean;
  rotation: FocusRotation | undefined;
  projects: readonly FocusProject[];
  /** The header icon. */
  trigger: ReactElement;
  onOpen: () => void;
  onClose: () => void;
  onChange: (weekday: string, projects: FocusProject[]) => void;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);

  const toggle = (key: string, p: FocusProject) => {
    const cur = rotation?.[key] ?? [];
    const on = cur.some((x) => x.id === p.id);
    if (!on && cur.length >= DAY_FOCUS_MAX_PROJECTS) {
      notify.info(`Up to ${DAY_FOCUS_MAX_PROJECTS} projects a day.`);
      return;
    }
    onChange(key, on ? cur.filter((x) => x.id !== p.id) : [...cur, p]);
  };

  return (
    <>
      {phone ? trigger : null}
      <Sheet
        open={open}
        onClose={onClose}
        variant={phone ? "bottom" : "anchored"}
        label="Weekly rotation"
        title="Weekly rotation"
        anchor={phone ? undefined : trigger}
        className="wkp-sheet"
        footer={
          phone ? (
            <Button variant="primary" size="lg" block onClick={onClose}>
              Done
            </Button>
          ) : undefined
        }
      >
        <div className="wkp" data-phone={phone || undefined}>
          <p className="wkp-line">
            A weekday can repeat its projects. Days you set by hand win.
          </p>
          <div className="wkp-rows">
            {WEEKDAYS.map(([key, name]) => {
              const cur = rotation?.[key] ?? [];
              const isOpen = openKey === key;
              return (
                <div className="wkp-rot" key={key}>
                  <button
                    type="button"
                    className="wkp-rot-head"
                    aria-expanded={isOpen}
                    onClick={() => setOpenKey(isOpen ? null : key)}
                  >
                    <span className="wkp-name">{name}</span>
                    <span className="wkp-rot-marks">
                      <FocusCluster
                        small
                        marks={cur.map((project) => ({
                          project,
                          kind: "planned" as const,
                        }))}
                      />
                      {cur.length ? null : (
                        <span className="wkp-rot-none">Not repeated</span>
                      )}
                    </span>
                  </button>
                  {isOpen
                    ? projects.map((p) => {
                        const on = cur.some((x) => x.id === p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className="wkp-pick wkp-sub"
                            role="checkbox"
                            aria-checked={on}
                            onClick={() => toggle(key, p)}
                          >
                            <FocusMark project={p} kind="planned" />
                            <span className="wkp-name">{p.name}</span>
                            <span className="wkp-cbx" data-on={on || undefined}>
                              {on ? <FiCheck size={12} aria-hidden /> : null}
                            </span>
                          </button>
                        );
                      })
                    : null}
                </div>
              );
            })}
          </div>
        </div>
      </Sheet>
    </>
  );
}
