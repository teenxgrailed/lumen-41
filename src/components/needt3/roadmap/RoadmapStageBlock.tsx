"use client";

import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import Link from "next/link";

import {
  LuArrowDown,
  LuArrowRight,
  LuArrowUp,
  LuCheck,
  LuEllipsis,
  LuFlag,
  LuHourglass,
  LuPin,
  LuPlus,
  LuX,
} from "react-icons/lu";

import {
  FOLDER_STYLES,
  FOLDER_STYLE_NAMES,
  type FolderStyleId,
} from "@/lib/needt3/folder-style";
import { useTasks } from "@/lib/needt3/hooks/tasks";
import type { V3Task } from "@/lib/needt3/map";
import { stagePaletteStyle } from "@/lib/needt3/roadmap-palette";
import {
  type RoadmapSource,
  type RoadmapStage,
  type StagePill,
  type StageStatus,
  blockedLabel,
} from "@/lib/needt3/roadmap-stages";

import { Folder } from "../ui/Folder";
import { PickList } from "./PickList";

export const STATUS_WORD: Record<StageStatus, string> = {
  done: "Done",
  current: "Now",
  next: "Next",
  blocked: "Blocked",
};

const GLYPH: Record<StageStatus, ReactNode> = {
  done: <LuCheck aria-hidden />,
  current: <LuFlag aria-hidden />,
  next: <LuArrowRight aria-hidden />,
  blocked: <LuHourglass aria-hidden />,
};

/** Pills drawn in the cluster; the rest is counted ("+4"). */
export const PILLS_SHOWN = 8;

/** The one line under a stage's title: where it is, and how far along. */
export function stageMeta(stage: RoadmapStage): string {
  const open = stage.totalCount - stage.doneCount;
  const word = STATUS_WORD[stage.status];
  if (stage.status === "blocked") {
    return blockedLabel(stage) ?? word;
  }
  if (stage.totalCount === 0) return word;
  if (stage.status === "done")
    return `${word} · ${stage.totalCount} ${stage.totalCount === 1 ? "task" : "tasks"}`;
  if (stage.doneCount === 0)
    return `${word} · ${open} ${open === 1 ? "task" : "tasks"}`;
  return `${word} · ${stage.doneCount} of ${stage.totalCount} done`;
}

/** Papers for the folder: as many as the stage has tasks (3 at most), no titles. */
function papers(stage: RoadmapStage) {
  return stage.pills
    .slice(0, 3)
    .map((p) => ({ key: p.id, title: "", muted: true }));
}

export interface StageBlockProps {
  stage: RoadmapStage;
  source: RoadmapSource;
  side: "left" | "right";
  first: boolean;
  last: boolean;
  busy: boolean;
  /** A stage of a project can take tasks (a goal's tasks are linked on the goal). */
  canAdd: boolean;
  /** The "Add a task" field is open on this stage. */
  adding: boolean;
  /** The adder field itself (only mounted while `adding`). */
  adder?: ReactNode;
  onPin: () => void;
  onStyle: (style: FolderStyleId | null) => void;
  onMove: (step: -1 | 1) => void;
  onClose: () => void;
  onToggleAdd: () => void;
  onUnlink: (pill: StagePill) => void;
  closing?: boolean;
}

/**
 * A pill is about to go: put focus on something that stays, so a keyboard or
 * screen-reader user is not dropped on the page. The cross of the next pill, else
 * the previous one, else the stage's own controls (or its menu on a phone).
 */
export function focusAfterRemoval(pill: Element | null) {
  if (!pill) return;
  const near = pill.nextElementSibling ?? pill.previousElementSibling;
  const stage = pill.closest("[data-rt-stage]");
  const targets = [
    near?.querySelector<HTMLElement>(".rt-pill-x"),
    stage?.querySelector<HTMLElement>("[data-rt-controls] button"),
    stage?.querySelector<HTMLElement>("[data-rt-menu] summary"),
  ];
  for (const el of targets) {
    el?.focus();
    if (el && document.activeElement === el) return;
  }
}

/** One pill: a task or step of the stage, an outlined chip that touches the next. */
function Pill({
  pill,
  canAdd,
  busy,
  onUnlink,
}: {
  pill: StagePill;
  canAdd: boolean;
  busy: boolean;
  onUnlink: (pill: StagePill) => void;
}) {
  const removable = canAdd && pill.via === "linked";
  return (
    <li
      className="rt-pill"
      data-rt-pill={pill.id}
      data-rt-via={pill.via}
      data-rt-done={pill.done ? "" : undefined}
    >
      {pill.done ? <LuCheck size={11} aria-hidden /> : null}
      <span className="rt-pill-text" title={pill.title}>
        {pill.title}
      </span>
      {removable ? (
        <button
          type="button"
          className="rt-pill-x"
          aria-label={`Take “${pill.title}” out of this stage`}
          disabled={busy}
          onClick={(e) => {
            focusAfterRemoval(e.currentTarget.closest("li"));
            onUnlink(pill);
          }}
          data-rt-unlink={pill.id}
        >
          <LuX size={11} aria-hidden />
        </button>
      ) : null}
    </li>
  );
}

/** Pin, look, move: shown on hover or focus on a desktop screen. */
function Controls({
  stage,
  first,
  last,
  busy,
  adding,
  canAdd,
  onPin,
  onStyle,
  onMove,
  onToggleAdd,
}: Pick<
  StageBlockProps,
  | "stage"
  | "first"
  | "last"
  | "busy"
  | "adding"
  | "canAdd"
  | "onPin"
  | "onStyle"
  | "onMove"
  | "onToggleAdd"
>) {
  return (
    <div className="rt-controls" data-rt-controls="">
      {canAdd ? (
        <button
          type="button"
          className="nx-btn nx-btn-text nx-btn-sm"
          aria-expanded={adding}
          onClick={onToggleAdd}
          data-rt-add-task=""
        >
          <LuPlus size={13} aria-hidden />
          Add a task
        </button>
      ) : null}
      {stage.status !== "done" ? (
        <button
          type="button"
          className="nx-btn nx-btn-text nx-btn-sm"
          disabled={busy}
          aria-pressed={stage.pinned}
          onClick={onPin}
          data-rt-pin=""
        >
          <LuPin size={13} aria-hidden />
          {stage.pinned ? "Unpin" : "Pin as current"}
        </button>
      ) : null}
      <PickList
        label={`Look of ${stage.title}`}
        value={stage.styleSet ? String(stage.style) : "turn"}
        disabled={busy}
        options={[
          {
            id: "turn",
            label: `Look: in turn (${FOLDER_STYLE_NAMES[stage.style]})`,
          },
          ...FOLDER_STYLES.map((id) => ({
            id: String(id),
            label: FOLDER_STYLE_NAMES[id],
          })),
        ]}
        onPick={(v) =>
          onStyle(v === "turn" ? null : (Number(v) as FolderStyleId))
        }
        attr={{ "data-rt-look": "" }}
      />
      <button
        type="button"
        className="btn-icon btn-ghost"
        aria-label="Move up"
        disabled={busy || first}
        onClick={() => onMove(-1)}
      >
        <LuArrowUp size={14} aria-hidden />
      </button>
      <button
        type="button"
        className="btn-icon btn-ghost"
        aria-label="Move down"
        disabled={busy || last}
        onClick={() => onMove(1)}
      >
        <LuArrowDown size={14} aria-hidden />
      </button>
    </div>
  );
}

/** The same actions behind one button: what a phone (or any screen without hover) shows. */
/**
 * The tasks of a stage past the ones the roadmap carries (a dozen), from the
 * tasks list. The same rules the roadmap counts by: same project as the stage,
 * live, not a stage; linked to this stage, or waiting on it with no live link to
 * another stage of the project. So the shown list adds up to the stage's count.
 */
export function restPills(
  stage: Pick<RoadmapStage, "id" | "pills">,
  all: readonly V3Task[]
): StagePill[] {
  const self = all.find((t) => t.id === stage.id);
  if (!self?.projectId) return [];
  const project = self.projectId;
  const carried = new Set(stage.pills.map((p) => p.id));
  const liveStages = new Set(
    all
      .filter((t) => t.isMilestone && t.projectId === project && !t.trashedAt)
      .map((t) => t.id)
  );
  return all
    .filter(
      (t) =>
        t.projectId === project &&
        !t.trashedAt &&
        !carried.has(t.id) &&
        !t.isMilestone &&
        t.id !== stage.id &&
        (t.roadmapStageId === stage.id ||
          (t.blockedBy === stage.id &&
            !(t.roadmapStageId && liveStages.has(t.roadmapStageId))))
    )
    .map(
      (t): StagePill =>
        t.roadmapStageId === stage.id
          ? {
              id: t.id,
              title: t.title,
              done: t.done,
              via: "linked",
              roadmapStageId: stage.id,
            }
          : { id: t.id, title: t.title, done: t.done, via: "waits" }
    );
}

/** The tasks list read once "+N" is open (mounted only then), as pills. */
function useRest(stage: RoadmapStage): StagePill[] {
  const tasksQ = useTasks();
  return useMemo(
    () => restPills(stage, tasksQ.data ?? []),
    [stage, tasksQ.data]
  );
}

function MorePills({
  stage,
  canAdd,
  busy,
  onUnlink,
}: {
  stage: RoadmapStage;
  canAdd: boolean;
  busy: boolean;
  onUnlink: (pill: StagePill) => void;
}) {
  const rest = useRest(stage);
  return (
    <>
      {rest.map((p) => (
        <Pill
          key={p.id}
          pill={p}
          canAdd={canAdd}
          busy={busy}
          onUnlink={onUnlink}
        />
      ))}
    </>
  );
}

/**
 * The menu's "Take out of this stage" entries for the tasks past the dozen, once
 * "+N" is open: the same list the cluster shows, so a phone (no crosses) can
 * take them out too.
 */
function MenuRest({
  stage,
  busy,
  head,
  onUnlink,
  act,
}: {
  stage: RoadmapStage;
  busy: boolean;
  head: boolean;
  onUnlink: (pill: StagePill) => void;
  act: (fn: () => void) => () => void;
}) {
  const linked = useRest(stage).filter((p) => p.via === "linked");
  return (
    <>
      {linked.length && !head ? (
        <li role="presentation" className="rt-menu-head">
          Take out of this stage
        </li>
      ) : null}
      {linked.map((p) => (
        <li role="none" key={p.id}>
          <button
            type="button"
            role="menuitem"
            className="rt-menu-take"
            disabled={busy}
            title={p.title}
            onClick={act(() => onUnlink(p))}
            data-rt-menu-unlink={p.id}
          >
            <LuX size={13} aria-hidden />
            <span>{p.title}</span>
          </button>
        </li>
      ))}
    </>
  );
}

function Menu({
  stage,
  first,
  last,
  busy,
  canAdd,
  onPin,
  onStyle,
  onMove,
  onToggleAdd,
  onUnlink,
  expanded,
}: Pick<
  StageBlockProps,
  | "stage"
  | "first"
  | "last"
  | "busy"
  | "canAdd"
  | "onPin"
  | "onStyle"
  | "onMove"
  | "onToggleAdd"
  | "onUnlink"
> & { expanded: boolean }) {
  const linked = canAdd ? stage.pills.filter((p) => p.via === "linked") : [];
  const ref = useRef<HTMLDetailsElement>(null);
  const trigger = () =>
    ref.current?.querySelector<HTMLElement>("summary") ?? null;
  const items = () =>
    Array.from(
      ref.current?.querySelectorAll<HTMLElement>(
        '[role^="menuitem"]:not(:disabled)'
      ) ?? []
    );
  const shut = (focusTrigger = false) => {
    if (ref.current) ref.current.open = false;
    if (focusTrigger) trigger()?.focus();
  };
  // A tap or click outside the open menu closes it (a <details> never does).
  useEffect(() => {
    const away = (e: Event) => {
      const el = ref.current;
      if (el?.open && e.target instanceof Node && !el.contains(e.target)) {
        el.open = false;
      }
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, []);
  // The menu closes on a choice and focus returns to its button, which stays
  // when the choice removes a task or reorders the stages.
  const act = (fn: () => void) => () => {
    shut(true);
    fn();
  };
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") {
      if (ref.current?.open) {
        e.preventDefault();
        shut(true);
      }
      return;
    }
    const list = items();
    if (!list.length) return;
    const at = list.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      list[(i + list.length) % list.length].focus();
    };
    if (e.key === "ArrowDown") {
      if (!ref.current?.open && at === -1) {
        e.preventDefault();
        if (ref.current) ref.current.open = true;
        requestAnimationFrame(() => items()[0]?.focus());
      } else go(at + 1);
    } else if (e.key === "ArrowUp") go(at === -1 ? list.length - 1 : at - 1);
    else if (e.key === "Home" && at !== -1) go(0);
    else if (e.key === "End" && at !== -1) go(list.length - 1);
    else if (e.key === "Tab" && ref.current?.open) shut();
  };
  return (
    <details ref={ref} className="rt-menu" data-rt-menu="" onKeyDown={onKey}>
      <summary
        className="rt-menu-trigger"
        aria-label={`Options for ${stage.title}`}
      >
        <LuEllipsis size={18} aria-hidden />
      </summary>
      <ul className="rt-menu-list" role="menu" aria-label={stage.title}>
        {canAdd ? (
          <li role="none">
            <button
              type="button"
              role="menuitem"
              onClick={act(onToggleAdd)}
              data-rt-add-task=""
            >
              Add a task
            </button>
          </li>
        ) : null}
        {stage.status !== "done" ? (
          <li role="none">
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={act(onPin)}
            >
              {stage.pinned ? "Unpin" : "Pin as current"}
            </button>
          </li>
        ) : null}
        <li role="none">
          <button
            type="button"
            role="menuitem"
            disabled={busy || first}
            onClick={act(() => onMove(-1))}
          >
            Move up
          </button>
        </li>
        <li role="none">
          <button
            type="button"
            role="menuitem"
            disabled={busy || last}
            onClick={act(() => onMove(1))}
          >
            Move down
          </button>
        </li>
        {linked.length ? (
          <li role="presentation" className="rt-menu-head">
            Take out of this stage
          </li>
        ) : null}
        {linked.map((p) => (
          <li role="none" key={p.id}>
            <button
              type="button"
              role="menuitem"
              className="rt-menu-take"
              disabled={busy}
              title={p.title}
              onClick={act(() => onUnlink(p))}
              data-rt-menu-unlink={p.id}
            >
              <LuX size={13} aria-hidden />
              <span>{p.title}</span>
            </button>
          </li>
        ))}
        {canAdd && expanded ? (
          <MenuRest
            stage={stage}
            busy={busy}
            head={linked.length > 0}
            onUnlink={onUnlink}
            act={act}
          />
        ) : null}
        <li role="presentation" className="rt-menu-head">
          Look
        </li>
        {[null, ...FOLDER_STYLES].map((id) => {
          const on = id === null ? !stage.styleSet : stage.style === id;
          return (
            <li role="none" key={id ?? "turn"}>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={on}
                disabled={busy}
                onClick={act(() => onStyle(id))}
              >
                {id === null ? "In turn" : FOLDER_STYLE_NAMES[id]}
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/**
 * One stage of the Roadmap: its node on the line, the big number, the title
 * and one line under it, the tasks as touching outlined pills, and the folder
 * in the stage's own look and colour. Pure: the screen passes the data and
 * what each control does.
 */
export function StageBlock(props: StageBlockProps) {
  const {
    stage,
    source,
    side,
    canAdd,
    adding,
    adder,
    busy,
    closing,
    onClose,
    onToggleAdd,
    onUnlink,
  } = props;
  const open = stage.totalCount - stage.doneCount;
  // The Roadmap carries a dozen pills a stage. "+N" opens the rest: every other
  // task of the stage that the tasks list holds (see MorePills).
  const [expanded, setExpanded] = useState(false);
  const shown = stage.pills.slice(
    0,
    expanded ? stage.pills.length : PILLS_SHOWN
  );
  const more = stage.totalCount - shown.length;
  const hidden =
    stage.pills.length > PILLS_SHOWN || stage.totalCount > shown.length;
  const empty = stage.totalCount === 0;
  const meta = stageMeta(stage);
  return (
    <li
      className="rt-stage"
      data-rt-stage={stage.id}
      data-rt-status={stage.status}
      data-rt-side={side}
      data-rt-empty-stage={empty ? "" : undefined}
      style={stagePaletteStyle(stage.index - 1)}
    >
      <span className="rt-node" aria-hidden="true">
        {stage.status === "done" ? <LuCheck size={11} /> : null}
      </span>
      <div className="rt-card">
        <div className="rt-copy">
          <div className="rt-head">
            <span className="rt-num wk-num" data-rt-num="">
              {stage.number}
            </span>
            <div className="rt-titles">
              <h3 className="rt-stage-title">{stage.title}</h3>
              <p
                className="rt-meta"
                data-rt-meta=""
                data-rt-blocked={blockedLabel(stage) ? "" : undefined}
                title={meta}
              >
                {meta}
                {stage.pinned ? " · pinned" : ""}
              </p>
            </div>
          </div>
          {shown.length ? (
            <ul className="rt-pills" aria-label={`Tasks of ${stage.title}`}>
              {shown.map((p) => (
                <Pill
                  key={p.id}
                  pill={p}
                  canAdd={canAdd}
                  busy={busy}
                  onUnlink={onUnlink}
                />
              ))}
              {expanded ? (
                <MorePills
                  stage={stage}
                  canAdd={canAdd}
                  busy={busy}
                  onUnlink={onUnlink}
                />
              ) : null}
              {more > 0 || (expanded && hidden) ? (
                <li className="rt-pill is-more" data-rt-more="">
                  <button
                    type="button"
                    className="rt-pill-text"
                    aria-expanded={expanded}
                    aria-label={
                      expanded
                        ? "Show fewer tasks"
                        : `Show ${more} more ${more === 1 ? "task" : "tasks"}`
                    }
                    onClick={() => setExpanded((v) => !v)}
                    data-rt-more-toggle=""
                  >
                    {expanded ? "Fewer" : `+${more}`}
                  </button>
                </li>
              ) : null}
            </ul>
          ) : canAdd ? (
            <p className="rt-quiet">
              <button
                type="button"
                className="rt-quiet-add"
                aria-expanded={adding}
                onClick={onToggleAdd}
                data-rt-add-task=""
              >
                <LuPlus size={12} aria-hidden />
                Add a task
              </button>
            </p>
          ) : source === "goals" ? (
            <p className="rt-quiet" data-rt-no-tasks="">
              <Link
                href={`/goals?goal=${encodeURIComponent(stage.id)}`}
                className="rt-quiet-add"
                data-rt-link-tasks=""
              >
                <LuPlus size={12} aria-hidden />
                Link tasks
              </Link>
            </p>
          ) : null}
          {adding ? adder : null}
          {stage.stepsDone ? (
            <div className="rt-close" data-rt-close="">
              <span className="rt-close-text">Steps done — close stage?</span>
              <button
                type="button"
                className="nx-btn nx-btn-text nx-btn-sm"
                disabled={closing}
                onClick={onClose}
                data-rt-close-stage={stage.id}
              >
                <LuCheck size={13} aria-hidden />
                Close stage
              </button>
            </div>
          ) : null}
        </div>
        <div className="rt-folder">
          <Folder
            label={stage.title}
            count={open > 0 ? open : undefined}
            unit="open"
            folderStyle={stage.style}
            hue="var(--rt-fill)"
            glyph={GLYPH[stage.status]}
            peeks={papers(stage)}
            ariaLabel={`${stage.title}, ${STATUS_WORD[stage.status]}`}
            extra={{ "data-rt-folder": String(stage.style) }}
          />
        </div>
        <Controls {...props} />
        <Menu {...props} expanded={expanded} />
      </div>
    </li>
  );
}
