"use client";

/* The phone's twins of OtherHoursGroup and ArchivedProjectsGroup. */
import { useState } from "react";

import { LuChevronDown } from "react-icons/lu";

import {
  useArchivedProjects,
  useOtherHours,
  useRestoreProject,
  useSaveOtherHours,
} from "@/lib/needt3/hooks/other-hours";
import { describeWeek } from "@/lib/needt3/other-hours";
import { weekIsValid } from "@/lib/work-week";

import { useMark } from "../../settings/SettingsContext";
import { pkCx } from "../kit";
import { WeekRows } from "./WeekRows";
import { PsGroup, PsRow } from "./parts";

export function PhoneOtherHours() {
  const mark = useMark();
  const list = useOtherHours().data ?? [];
  const save = useSaveOtherHours();
  const [open, setOpen] = useState<string | null>(null);
  if (!list.length) return null;
  return (
    <PsGroup
      title="Other hours"
      hint="For tasks set to these instead of your working hours."
    >
      {list.map((hours) => {
        const on = open === hours.id;
        return (
          <div key={hours.id} data-other-hours={hours.id}>
            <PsRow
              title={hours.name}
              desc={describeWeek(hours.week)}
              chevron={false}
              expanded={on}
              onOpen={() => setOpen(on ? null : hours.id)}
              value={
                <span className={pkCx("ps-fold", on && "is-open")} aria-hidden>
                  <LuChevronDown size={16} />
                </span>
              }
            />
            {on ? (
              <WeekRows
                week={hours.week}
                onChange={(week) => {
                  if (!weekIsValid(week)) return;
                  void save.mutateAsync({ ...hours, week }).then(mark);
                }}
              />
            ) : null}
          </div>
        );
      })}
    </PsGroup>
  );
}

export function PhoneArchivedProjects() {
  const list = useArchivedProjects().data ?? [];
  const restore = useRestoreProject();
  if (!list.length) return null;
  return (
    <PsGroup title="Archived projects">
      {list.map((project) => (
        <PsRow
          key={project.id}
          title={project.name}
          control={
            <button
              type="button"
              className="pk-btn is-chip"
              disabled={restore.isPending}
              onClick={() => restore.mutate(project)}
            >
              <span className="pk-btn-cut">Restore</span>
            </button>
          }
        />
      ))}
    </PsGroup>
  );
}
