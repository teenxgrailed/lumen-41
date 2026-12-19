"use client";

import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useRouter } from "next/navigation";

import {
  FiCheck,
  FiChevronDown,
  FiChevronLeft,
  FiChevronRight,
  FiChevronUp,
  FiRepeat,
} from "react-icons/fi";

import type {
  FocusDay,
  FocusKind,
  FocusProject,
  FocusProposal,
} from "@/lib/needt3/day-focus";
import { addDays } from "@/lib/needt3/derive";
import { useNow } from "@/lib/needt3/hooks/clock";
import {
  useAcceptProposal,
  useDayFocus,
  useDismissProposal,
  useSetDayFocus,
  useSetRotation,
} from "@/lib/needt3/hooks/day-focus";
import { useEvents } from "@/lib/needt3/hooks/events";
import { useProjects } from "@/lib/needt3/hooks/projects";
import { useTimeZone, useWeekStartDay } from "@/lib/needt3/hooks/settings";
import { useTasks } from "@/lib/needt3/hooks/tasks";
import { projectColor } from "@/lib/needt3/project-color";

import { Button, IconButton, Surface } from "../ds";
import { clockAt } from "../phone/home/clock";
import { usePhoneUi } from "../root/phone-ui-context";
import { FocusCluster, FocusMark } from "./FocusMark";
import { FocusPicker, type PickerChoice } from "./FocusPicker";
import { RotationSheet } from "./RotationSheet";
import {
  type Mark,
  type ProjectRow,
  cellAria,
  cellName,
  dayMarks,
  dayTasks,
  emptyDay,
  eventsOn,
  monthGrid,
  monthTitle,
  needsConfirm,
  panelAction,
  projectRows,
  relOf,
  rotationKey,
  shiftMonth,
  suggestedBy,
  summaryLine,
  visibleRange,
  weekDates,
  weekRange,
  weekdayName,
  weekdayShort,
} from "./week-project-model";

const DOW_LETTERS = (first: string) =>
  weekDates(first).map((d) => weekdayShort(d));

/**
 * WEEK BY PROJECT (Home). Which projects each day was, or will be, about:
 * the cover of each in a ring, solid for what was worked on, dashed for what
 * is planned, dotted for what an agent suggests. The week, or the month, and
 * under it the selected day: its projects, tasks and any suggestion. The
 * existing "Week ahead" tab and rail tile stay as they were.
 */
export function WeekByProject() {
  const router = useRouter();
  const tz = useTimeZone();
  const now = useNow();
  const { today } = clockAt(now, tz);
  const startDay = useWeekStartDay();
  const phone = usePhoneUi() === "phone";

  const [expanded, setExpanded] = useState(false);
  const [anchorDate, setAnchorDate] = useState<string | null>(null);
  const [selDate, setSelDate] = useState<string | null>(null);
  const [picker, setPicker] = useState<FocusKind | null>(null);
  const [rotationOpen, setRotationOpen] = useState(false);
  const focusAfter = useRef<string | null>(null);

  const anchor = anchorDate ?? today;
  const selected = selDate ?? today;
  const range = useMemo(
    () => visibleRange(expanded, anchor, startDay),
    [expanded, anchor, startDay]
  );
  const focus = useDayFocus(range.from, range.to);
  const projectsQuery = useProjects();
  const tasksQuery = useTasks();
  const eventsQuery = useEvents(range);
  const setFocus = useSetDayFocus();
  const setRotation = useSetRotation();
  const accept = useAcceptProposal();
  const dismiss = useDismissProposal();

  const days = useMemo(() => {
    const map = new Map<string, FocusDay>();
    for (const d of focus.data?.days ?? []) map.set(d.date, d);
    return map;
  }, [focus.data]);
  const dayOf = useCallback(
    (date: string) => days.get(date) ?? emptyDay(date),
    [days]
  );

  const active: FocusProject[] = useMemo(
    () =>
      (projectsQuery.data ?? [])
        .filter((p) => !p.archived && !p.trashedAt)
        .map((p) => ({
          id: p.id,
          name: p.name,
          color: p.color,
          icon: p.icon,
          coverUrl: p.coverUrl ?? null,
        })),
    [projectsQuery.data]
  );
  const activeIds = useMemo(() => new Set(active.map((p) => p.id)), [active]);
  const noProjects = projectsQuery.isSuccess && active.length === 0;

  // the flag is off for this person: the server answers 404, nothing is drawn
  if (focus.isSuccess && focus.data === null) return null;

  const loading = focus.isPending;
  const failed = focus.isError;
  const week = weekDates(range.from).slice(0, 7);

  const go = (date: string) => {
    setSelDate(date);
    if (date < range.from || date > range.to) setAnchorDate(date);
    focusAfter.current = date;
  };
  const prev = () => {
    if (expanded) {
      const first = shiftMonth(anchor, -1);
      setAnchorDate(first);
      setSelDate(first.slice(0, 7) === today.slice(0, 7) ? today : first);
    } else {
      setAnchorDate(addDays(anchor, -7));
      setSelDate(addDays(selected, -7));
    }
  };
  const next = () => {
    if (expanded) {
      const first = shiftMonth(anchor, 1);
      setAnchorDate(first);
      setSelDate(first.slice(0, 7) === today.slice(0, 7) ? today : first);
    } else {
      setAnchorDate(addDays(anchor, 7));
      setSelDate(addDays(selected, 7));
    }
  };
  const toToday = () => {
    setAnchorDate(null);
    setSelDate(null);
  };
  const toggleExpanded = () => {
    setAnchorDate(selected);
    setExpanded((v) => !v);
  };

  const day = dayOf(selected);
  const rel = relOf(selected, today);
  const marksOf = (d: FocusDay): Mark[] => dayMarks(d, today);
  const focusIds = [
    ...day.worked.map((p) => p.id),
    ...day.planned.map((x) => x.project.id),
  ];
  const tasks = tasksQuery.data;
  const list = tasks ? dayTasks(tasks, selected, today, focusIds) : [];
  const evCount = eventsQuery.data
    ? eventsOn(eventsQuery.data, selected).length
    : (day.counts?.events ?? 0);
  const taskCount = tasks ? list.length : (day.counts?.tasks ?? 0);
  const rows = projectRows(day, tasks ?? [], today);
  const action = panelAction(day, today);
  const confirm = needsConfirm(day, today);
  const openKind: FocusKind =
    rel === "future"
      ? "planned"
      : rel === "past"
        ? "worked"
        : day.worked.length
          ? "worked"
          : "planned";

  const commit = (choice: PickerChoice) => {
    setFocus.mutate({
      date: selected,
      kind: choice.kind,
      projects: choice.projects,
    });
    if (choice.repeat !== null)
      setRotation.mutate({
        rules: {
          [rotationKey(selected)]: choice.repeat ? choice.projects : [],
        },
      });
  };
  const confirmWorked = () =>
    setFocus.mutate({
      date: selected,
      kind: "worked",
      projects: day.planned.map((x) => x.project),
    });

  return (
    <Surface
      as="section"
      variant="raised"
      size="lg"
      pad="md"
      className="wp"
      data-wp={expanded ? "month" : "week"}
      data-phone={phone || undefined}
      aria-label="Week by project"
    >
      <header className="wp-head">
        <h3 className="wp-title">Week by project</h3>
        <span className="wp-nav">
          <IconButton
            label={expanded ? "Previous month" : "Previous week"}
            icon={<FiChevronLeft size={16} />}
            onClick={prev}
          />
          <span className="wp-range" aria-live="polite">
            {expanded ? monthTitle(anchor) : weekRange(range.from)}
          </span>
          <IconButton
            label={expanded ? "Next month" : "Next week"}
            icon={<FiChevronRight size={16} />}
            onClick={next}
          />
        </span>
        <RotationSheet
          open={rotationOpen}
          phone={phone}
          rotation={focus.data?.rotation}
          projects={active}
          onOpen={() => setRotationOpen(true)}
          onClose={() => setRotationOpen(false)}
          onChange={(key, projects) =>
            setRotation.mutate({ rules: { [key]: projects } })
          }
          trigger={
            <IconButton
              label="Weekly rotation"
              icon={<FiRepeat size={16} />}
              pressed={rotationOpen}
              onClick={() => setRotationOpen((v) => !v)}
            />
          }
        />
        <IconButton
          label={expanded ? "Collapse to week" : "Expand to month"}
          icon={
            expanded ? <FiChevronUp size={16} /> : <FiChevronDown size={16} />
          }
          aria-expanded={expanded}
          onClick={toggleExpanded}
        />
      </header>

      {failed ? (
        <div className="wp-state" role="alert">
          <p>Could not load your week.</p>
          <Button variant="text" onClick={() => void focus.refetch()}>
            Try again
          </Button>
        </div>
      ) : expanded ? (
        <MonthGrid
          anchor={anchor}
          startDay={startDay}
          today={today}
          selected={selected}
          loading={loading}
          dayOf={dayOf}
          marksOf={marksOf}
          onPick={go}
          focusAfter={focusAfter}
          legend={active}
          onToday={toToday}
          away={selected !== today || anchor.slice(0, 7) !== today.slice(0, 7)}
        />
      ) : (
        <div
          className="wp-strip"
          role="group"
          aria-label="Week by project"
          data-loading={loading || undefined}
        >
          {week.map((date) => (
            <DayCell
              key={date}
              date={date}
              today={today}
              selected={selected}
              loading={loading}
              day={dayOf(date)}
              marks={marksOf(dayOf(date))}
              phone={phone}
              onPick={go}
              onMove={(to) => go(to)}
              focusAfter={focusAfter}
            />
          ))}
        </div>
      )}

      {!failed ? (
        <div className="wp-panel" data-loading={loading || undefined}>
          {noProjects ? (
            <div className="wp-state">
              <p>No projects yet. Create one to give your days a focus.</p>
              <Button
                variant="secondary"
                onClick={() => router.push("/projects")}
              >
                Create a project
              </Button>
            </div>
          ) : (
            <>
              <div
                className="wp-ph"
                data-back={(selected !== today && !expanded) || undefined}
              >
                <span className="wp-sum">
                  {loading
                    ? " "
                    : summaryLine(selected, today, evCount, taskCount)}
                </span>
                {selected !== today && !expanded ? (
                  <Button variant="text" data-wp-today="" onClick={toToday}>
                    Today
                  </Button>
                ) : null}
                <Button
                  variant="text"
                  disabled={loading}
                  onClick={() => setPicker(openKind)}
                >
                  {action}
                </Button>
                <FocusPicker
                  open={picker !== null}
                  phone={phone}
                  day={day}
                  today={today}
                  initialKind={picker ?? openKind}
                  projects={active}
                  rotation={focus.data?.rotation}
                  anchor={<span className="wp-anchor" aria-hidden="true" />}
                  onCommit={commit}
                  onClose={() => setPicker(null)}
                />
              </div>

              {!loading &&
              !rows.worked.length &&
              !rows.planned.length &&
              !day.proposed.length ? (
                <p className="wp-note">No focus set. The day stays open.</p>
              ) : null}

              {rows.worked.length ? (
                <ProjectGroup
                  title="Worked on"
                  rows={rows.worked}
                  activeIds={activeIds}
                  loaded={projectsQuery.isSuccess}
                />
              ) : null}
              {confirm ? (
                <>
                  <ProjectGroup
                    title="Planned, not confirmed"
                    rows={rows.planned.map((r) => ({
                      ...r,
                      meta: "Not confirmed",
                    }))}
                    activeIds={activeIds}
                    loaded={projectsQuery.isSuccess}
                  />
                  <div className="wp-confirm">
                    <Button variant="secondary" onClick={confirmWorked}>
                      Worked on this
                    </Button>
                    <Button variant="text" onClick={() => setPicker("worked")}>
                      Change
                    </Button>
                  </div>
                </>
              ) : rows.planned.length ? (
                <ProjectGroup
                  title="Planned"
                  rows={rows.planned}
                  activeIds={activeIds}
                  loaded={projectsQuery.isSuccess}
                />
              ) : null}

              {day.proposed.length && rel !== "past"
                ? day.proposed.map((p) => (
                    <Proposal
                      key={p.id}
                      p={p}
                      onAccept={() =>
                        accept.mutate({ id: p.id, date: selected })
                      }
                      onDismiss={() =>
                        dismiss.mutate({ id: p.id, date: selected })
                      }
                    />
                  ))
                : null}

              {list.length ? (
                <>
                  <p className="wp-g">
                    {rel === "past" ? "Done that day" : "Tasks"}
                  </p>
                  <ul className="wp-tasks">
                    {list.slice(0, 4).map((t) => {
                      const proj = active.find((p) => p.id === t.projectId);
                      const hue = proj
                        ? projectColor(proj.id, proj.color)
                        : "var(--ds-ink-40)";
                      const time = t.done
                        ? (t.completedAt ?? "").slice(11, 16)
                        : (t.scheduledStart ?? "").slice(0, 10) === selected
                          ? (t.scheduledStart ?? "").slice(11, 16)
                          : "";
                      return (
                        <li
                          className="wp-task"
                          data-done={t.done || undefined}
                          key={t.id}
                          style={{ ["--fm-hue" as string]: hue }}
                        >
                          <span className="wp-chk" aria-hidden="true">
                            {t.done ? <FiCheck size={10} /> : null}
                          </span>
                          <span className="wp-tt">{t.title}</span>
                          {time ? <span className="wp-tm">{time}</span> : null}
                        </li>
                      );
                    })}
                  </ul>
                </>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </Surface>
  );
}

function DayCell({
  date,
  today,
  selected,
  loading,
  day,
  marks,
  phone,
  onPick,
  onMove,
  focusAfter,
}: {
  date: string;
  today: string;
  selected: string;
  loading: boolean;
  day: FocusDay;
  marks: Mark[];
  phone: boolean;
  onPick: (date: string) => void;
  onMove: (date: string) => void;
  focusAfter: React.MutableRefObject<string | null>;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusAfter.current === date) {
      ref.current?.focus();
      focusAfter.current = null;
    }
  });
  const name = cellName(marks);
  const rel = relOf(date, today);
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!by) return;
    e.preventDefault();
    onMove(addDays(date, by));
  };
  return (
    <button
      ref={ref}
      type="button"
      className="wp-day"
      data-sel={date === selected || undefined}
      data-rel={rel}
      aria-pressed={date === selected}
      aria-label={loading ? weekdayName(date) : cellAria(day, marks, today)}
      tabIndex={date === selected ? 0 : -1}
      onClick={() => onPick(date)}
      onKeyDown={onKey}
    >
      <span className="wp-dow">{weekdayShort(date)}</span>
      <span className="wp-date">{Number(date.slice(8, 10))}</span>
      <span className="wp-marks">
        {loading ? (
          <span className="wkc wkc-n1">
            <span className="wkm wkm-skel" />
          </span>
        ) : (
          <FocusCluster marks={marks} empty />
        )}
      </span>
      {!phone ? (
        <span className="wp-name" data-none={name.none || undefined}>
          {loading ? " " : name.text}
        </span>
      ) : null}
    </button>
  );
}

function MonthGrid({
  anchor,
  startDay,
  today,
  selected,
  loading,
  dayOf,
  marksOf,
  onPick,
  focusAfter,
  legend,
  onToday,
  away,
}: {
  anchor: string;
  startDay: "monday" | "sunday";
  today: string;
  selected: string;
  loading: boolean;
  dayOf: (date: string) => FocusDay;
  marksOf: (d: FocusDay) => Mark[];
  onPick: (date: string) => void;
  focusAfter: React.MutableRefObject<string | null>;
  legend: readonly FocusProject[];
  onToday: () => void;
  away: boolean;
}) {
  const grid = useMemo(() => monthGrid(anchor, startDay), [anchor, startDay]);
  const refs = useRef(new Map<string, HTMLButtonElement | null>());
  useEffect(() => {
    const date = focusAfter.current;
    if (date && refs.current.get(date)) {
      refs.current.get(date)?.focus();
      focusAfter.current = null;
    }
  });
  const onKey = (date: string) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const by =
      e.key === "ArrowLeft"
        ? -1
        : e.key === "ArrowRight"
          ? 1
          : e.key === "ArrowUp"
            ? -7
            : e.key === "ArrowDown"
              ? 7
              : 0;
    if (!by) return;
    e.preventDefault();
    onPick(addDays(date, by));
  };
  const sample: FocusProject | undefined = legend[0];
  return (
    <>
      <div className="wp-month" role="group" aria-label="Month by project">
        <div className="wp-mdow" aria-hidden="true">
          {DOW_LETTERS(grid[0][0].date).map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        {grid.map((row) => (
          <div className="wp-mrow" key={row[0].date}>
            {row.map((c) => {
              const d = dayOf(c.date);
              const marks = c.other ? [] : marksOf(d);
              return (
                <button
                  key={c.date}
                  type="button"
                  ref={(el) => {
                    refs.current.set(c.date, el);
                  }}
                  className="wp-mday"
                  data-sel={c.date === selected || undefined}
                  data-rel={relOf(c.date, today)}
                  data-other={c.other || undefined}
                  aria-pressed={c.date === selected}
                  aria-label={cellAria(d, marks, today)}
                  tabIndex={c.date === selected ? 0 : -1}
                  onClick={() => onPick(c.date)}
                  onKeyDown={onKey(c.date)}
                >
                  <span className="wp-date">{Number(c.date.slice(8, 10))}</span>
                  <span className="wp-mm">
                    {c.other || loading ? null : marks.length ? (
                      <FocusCluster marks={marks} small />
                    ) : (
                      <span className="wp-quiet" />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {sample ? (
        <div className="wp-key" aria-hidden="true">
          {(["worked", "planned", "suggest"] as const).map((k) => (
            <span key={k}>
              <FocusMark project={sample} kind={k} by="claude" />
              {k === "worked"
                ? "Worked on"
                : k === "planned"
                  ? "Planned"
                  : "Suggested"}
            </span>
          ))}
          {away ? (
            <Button variant="text" className="wp-today" onClick={onToday}>
              Today
            </Button>
          ) : null}
        </div>
      ) : null}
      {legend.length ? (
        <div className="wp-key wp-legend" aria-hidden="true">
          {legend.slice(0, 8).map((p) => (
            <span key={p.id}>
              <FocusMark project={p} kind="worked" />
              {p.name}
            </span>
          ))}
        </div>
      ) : null}
    </>
  );
}

function ProjectGroup({
  title,
  rows,
  activeIds,
  loaded,
}: {
  title: string;
  rows: ProjectRow[];
  activeIds: ReadonlySet<string>;
  loaded: boolean;
}) {
  return (
    <>
      <p className="wp-g">{title}</p>
      <ul className="wp-rows">
        {rows.map((r) => {
          const archived = loaded && !activeIds.has(r.project.id);
          const meta = [
            archived ? "Archived" : "",
            r.source === "rotation" ? "Weekly rotation" : "",
            r.meta,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <li className="wp-row" key={`${r.kind}-${r.project.id}`}>
              <FocusMark
                project={r.project}
                kind={r.kind === "planned" ? "planned" : "worked"}
              />
              <span className="wp-nm">{r.project.name}</span>
              <span className="wp-me">{meta}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Proposal({
  p,
  onAccept,
  onDismiss,
}: {
  p: FocusProposal;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  return (
    <>
      <p className="wp-g">Suggested</p>
      <div className="wp-sug">
        <FocusMark project={p.project} kind="suggest" by={p.by} />
        <span className="wp-main">
          <span className="wp-nm">{p.project.name}</span>
          <span className="wp-me">{suggestedBy(p)}</span>
        </span>
        <span className="wp-acts">
          <Button variant="text" onClick={onDismiss}>
            Dismiss
          </Button>
          <Button variant="secondary" onClick={onAccept}>
            Accept
          </Button>
        </span>
      </div>
      {p.note ? <p className="wp-note">{p.note}</p> : null}
    </>
  );
}
