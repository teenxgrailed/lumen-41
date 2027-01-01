"use client";

import { useState } from "react";

import { LuChevronDown } from "react-icons/lu";

import { useSchedule, useUpdateSchedule } from "@/lib/needt3/hooks/account";
import {
  hasHandHours,
  highEnergyChoice,
  highEnergyColumns,
  useHasChronotype,
} from "@/lib/needt3/hooks/energy-curve";
import { useNewTasksMode } from "@/lib/needt3/hooks/new-tasks";
import {
  useSetPref,
  useSettings,
  useUpdateSettings,
} from "@/lib/needt3/hooks/settings";
import {
  NEW_TASKS_HINT,
  NEW_TASKS_OPTIONS,
  isNewTasksMode,
} from "@/lib/needt3/new-tasks";
import { type WeekHours, legacyColumns, weekIsValid } from "@/lib/work-week";

import { zoneOptions } from "../../settings/DaySection";
import { useMark } from "../../settings/SettingsContext";
import { minutes, planningSummary, plansWeekends } from "../../settings/derive";
import { pkCx } from "../kit";
import { PhoneEnergyCurveRow } from "./EnergyCurveRow";
import { PhonePersonalDefaults } from "./PersonalDefaults";
import { WeekRows } from "./WeekRows";
import { CLOCK_OPTIONS, VIEW_OPTIONS, WEEK_OPTIONS } from "./model";
import { PsGroup, PsPick, PsRow, PsSeg, PsSwitch } from "./parts";

const noop = () => undefined;

/**
 * Your day. The desktop's rules, unchanged:
 *   - working hours are per weekday (a switch and up to two ranges each) and
 *     are written only once the schedule has loaded, as the whole week, so a
 *     change to one day leaves the others as they were;
 *   - week start, zone and the calendar's view are `UserSettings` columns, off
 *     until settings load;
 *   - Hide done is the calendar's own `prefs.calHideDone`, merged into the
 *     loaded prefs only (`useSetPref` refuses before they load).
 *
 * //todo: Plan automatically, Plan my day puts first (Pro), Keep focus blocks
 * free and Shortest work block have no scheduler setting behind them yet; they
 * are not drawn, as on the desktop.
 */
export function DayPage() {
  const mark = useMark();
  const settings = useSettings();
  const update = useUpdateSettings();
  const setPref = useSetPref();
  const schedule = useSchedule();
  const setSchedule = useUpdateSchedule();
  const [open, setOpen] = useState(false);
  const newTasks = useNewTasksMode();
  const s = settings.data;
  const sch = schedule.data;
  const energy = highEnergyChoice(sch, useHasChronotype());
  const week = sch?.weekHours ?? [];
  const weekends = plansWeekends(week.filter((e) => e.on).map((e) => e.day));

  const save = (patch: Parameters<typeof update.mutateAsync>[0]) =>
    void update.mutateAsync(patch).then(mark).catch(noop);
  const saveSchedule = (
    patch: Parameters<typeof setSchedule.mutateAsync>[0]
  ) => {
    if (!sch) return;
    void setSchedule.mutateAsync(patch).then(mark).catch(noop);
  };
  const saveWeek = (next: WeekHours) => {
    if (!weekIsValid(next)) return;
    saveSchedule({ weekHours: next, ...legacyColumns(next) });
  };
  const hideDone = s?.prefs.calHideDone === true;

  return (
    <>
      <PsGroup
        title="Working hours"
        hint="Needt only plans work between these times."
      >
        <WeekRows week={week} disabled={!sch} onChange={saveWeek} />
        <PsPick
          title="High-energy hours"
          desc="Heavy tasks go here; lighter ones later."
          value={energy.value}
          options={energy.options}
          disabled={!sch}
          onChange={(v) => {
            const cols = highEnergyColumns(v);
            if (cols) saveSchedule(cols);
          }}
        />
        <PhoneEnergyCurveRow handSet={hasHandHours(sch)} />
        <PsRow
          title="Week starts"
          control={
            <PsSeg
              label="Week starts"
              value={s?.weekStartDay === "sunday" ? "sunday" : "monday"}
              options={WEEK_OPTIONS}
              disabled={!s}
              onChange={(v) => save({ weekStartDay: v })}
            />
          }
        />
        <PsPick
          title="Time zone"
          value={s?.timeZone ?? "UTC"}
          options={zoneOptions(s?.timeZone ?? "UTC")}
          disabled={!s}
          onChange={(v) => save({ timeZone: v })}
        />
      </PsGroup>
      <PsGroup hint={NEW_TASKS_HINT}>
        <PsRow
          title="New tasks"
          control={
            <PsSeg
              label="New tasks"
              value={newTasks.mode}
              options={NEW_TASKS_OPTIONS}
              disabled={!newTasks.loaded}
              onChange={(v) => {
                if (isNewTasksMode(v))
                  void newTasks
                    .set(v)
                    .then((saved) => saved && mark())
                    .catch(noop);
              }}
            />
          }
        />
      </PsGroup>
      <PhonePersonalDefaults />
      <PsGroup
        title="Calendar"
        hint="Week shows the grid; Agenda lists each day's events and tasks in order."
      >
        <PsRow
          title="Opens in"
          control={
            <PsSeg
              label="Calendar opens in"
              value={s?.defaultView === "days" ? "days" : "week"}
              options={VIEW_OPTIONS}
              disabled={!s}
              onChange={(v) => save({ defaultView: v })}
            />
          }
        />
        <PsRow
          title="Time format"
          control={
            <PsSeg
              label="Time format"
              value={s?.timeFormat === "12h" ? "12h" : "24h"}
              options={CLOCK_OPTIONS}
              disabled={!s}
              onChange={(v) => save({ timeFormat: v })}
            />
          }
        />
        <PsRow
          title="Hide done"
          desc="Finished tasks leave the calendar."
          control={
            <PsSwitch
              label="Hide done in calendar"
              on={hideDone}
              disabled={!s}
              onChange={(v) =>
                void setPref("calHideDone", v)
                  .then((saved) => saved && mark())
                  .catch(noop)
              }
            />
          }
        />
      </PsGroup>
      <PsGroup>
        <PsRow
          title="Planning options"
          desc={
            open
              ? "How Needt fills your free time."
              : planningSummary({
                  weekends,
                  bufferMinutes: sch?.bufferMinutes ?? 15,
                })
          }
          chevron={false}
          expanded={open}
          onOpen={() => setOpen((o) => !o)}
          value={
            <span className={pkCx("ps-fold", open && "is-open")} aria-hidden>
              <LuChevronDown size={16} />
            </span>
          }
          data={{ "data-ps-adv": "" }}
        />
        {open ? (
          <>
            <PsPick
              title="Gap between tasks"
              desc="Free time left between two planned tasks."
              value={String(sch?.bufferMinutes ?? 15)}
              options={minutes([0, 5, 10, 15])}
              disabled={!sch}
              onChange={(v) => saveSchedule({ bufferMinutes: Number(v) })}
            />
          </>
        ) : null}
      </PsGroup>
    </>
  );
}
