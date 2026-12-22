"use client";

import { type CSSProperties, type ReactNode, useRef } from "react";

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
          onClick={() => onUnlink(pill)}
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
>) {
  const linked = canAdd ? stage.pills.filter((p) => p.via === "linked") : [];
  const ref = useRef<HTMLDetailsElement>(null);
  const shut = () => {
    if (ref.current) ref.current.open = false;
  };
  const act = (fn: () => void) => () => {
    shut();
    fn();
  };
  return (
    <details
      ref={ref}
      className="rt-menu"
      data-rt-menu=""
      onKeyDown={(e) => {
        if (e.key === "Escape") shut();
      }}
    >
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
  const shown = stage.pills.slice(0, PILLS_SHOWN);
  const more = stage.totalCount - shown.length;
  const empty = stage.totalCount === 0;
  const meta = stageMeta(stage);
  return (
    <li
      className="rt-stage"
      data-rt-stage={stage.id}
      data-rt-status={stage.status}
      data-rt-side={side}
      data-rt-empty-stage={empty ? "" : undefined}
      style={{ "--rt-hue": stage.hue } as CSSProperties}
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
              {more > 0 ? (
                <li className="rt-pill is-more" data-rt-more="">
                  +{more}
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
            hue={stage.hue}
            glyph={GLYPH[stage.status]}
            peeks={papers(stage)}
            ariaLabel={`${stage.title}, ${STATUS_WORD[stage.status]}`}
            extra={{ "data-rt-folder": String(stage.style) }}
          />
        </div>
        <Controls {...props} />
        <Menu {...props} />
      </div>
    </li>
  );
}
