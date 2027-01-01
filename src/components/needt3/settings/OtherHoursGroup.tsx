"use client";

import { useState } from "react";

import { FiChevronDown, FiChevronRight } from "react-icons/fi";

import {
  useOtherHours,
  useSaveOtherHours,
} from "@/lib/needt3/hooks/other-hours";
import { describeWeek } from "@/lib/needt3/other-hours";
import { weekIsValid } from "@/lib/work-week";

import { useMark } from "./SettingsContext";
import { WeekHoursRows } from "./WeekHoursRows";
import { SGroup, SRow } from "./kit";

/** The hours a task can be told to use instead of the working hours. */
export function OtherHoursGroup() {
  const mark = useMark();
  const list = useOtherHours().data ?? [];
  const save = useSaveOtherHours();
  const [open, setOpen] = useState<string | null>(null);
  if (!list.length) return null;
  return (
    <SGroup
      title="Other hours"
      hint="For tasks set to these instead of your working hours."
    >
      {list.map((hours) => {
        const on = open === hours.id;
        return (
          <div key={hours.id} data-other-hours={hours.id}>
            <SRow
              title={hours.name}
              desc={describeWeek(hours.week)}
              expanded={on}
              onClick={() => setOpen(on ? null : hours.id)}
            >
              {on ? (
                <FiChevronDown size={14} aria-hidden />
              ) : (
                <FiChevronRight size={14} aria-hidden />
              )}
            </SRow>
            {on ? (
              <WeekHoursRows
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
    </SGroup>
  );
}
