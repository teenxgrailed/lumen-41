"use client";

import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { Editor } from "@tiptap/core";

import { scrollParentOf } from "@/components/pages/phone-bar/bar-logic";

import { type Box, indexAt, measureTable, tableBodyAt } from "./table-geometry";
import { isHeaderRow } from "./table-model";
import {
  type FillDirection,
  fillFrom,
  fillToNeighbour,
  selectedRect,
  writable,
} from "./table-write";

const SIZE = 9;
/** A press that moved less than this is a click, not a drag. */
/** `.needt-sel-l:first-child::after` in page-table.css. */
const FIRST_COLUMN_RING_PX = 6;
const DRAG_PX = 4;
/** Dragging this close to the edge of the scroller scrolls it. */
const EDGE_PX = 48;

interface Target {
  direction: FillDirection;
  count: number;
  area: Box;
}

/** The box round the cells from (top, left) up to (bottom, right). */
function around(
  rows: Box[],
  columns: Box[],
  top: number,
  left: number,
  bottom: number,
  right: number
): Box {
  const last = columns[right - 1];
  const foot = rows[bottom - 1];
  return {
    left: columns[left].left,
    top: rows[top].top,
    width: last.left + last.width - columns[left].left,
    height: foot.top + foot.height - rows[top].top,
  };
}

/**
 * The small square at the corner of the selected cells: drag it to carry the
 * values or their series on, double click it to fill down.
 */
export function FillHandle({
  editor,
  layer,
}: {
  editor: Editor;
  layer: RefObject<HTMLDivElement | null>;
}) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [, setRevision] = useState(0);
  const dragging = useRef(false);
  const wanted = useRef<Target | null>(null);
  const from = useRef({ x: 0, y: 0 });

  // Keep it on the corner through edits, selection, scrolling and resizing.
  useEffect(() => {
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setRevision((value) => value + 1));
    };
    editor.on("transaction", later);
    window.addEventListener("scroll", later, true);
    window.addEventListener("resize", later);
    return () => {
      cancelAnimationFrame(frame);
      editor.off("transaction", later);
      window.removeEventListener("scroll", later, true);
      window.removeEventListener("resize", later);
    };
  }, [editor]);

  const place = () => {
    let next: { left: number; top: number } | null = null;
    const origin = layer.current;
    const selected =
      origin && !editor.isDestroyed && editor.isEditable
        ? selectedRect(editor)
        : null;
    if (origin && selected && writable(selected.table)) {
      const body = tableBodyAt(editor, selected.tablePos);
      const measured = body && measureTable(editor, body, origin);
      if (measured) {
        const { rows, columns, frame } = measured;
        const { bottom, right } = selected.rect;
        const x = columns[right - 1].left + columns[right - 1].width;
        const y = rows[bottom - 1].top + rows[bottom - 1].height;
        // Not when a wide table has scrolled that corner out of sight.
        if (x >= frame.left - 1 && x <= frame.left + frame.width + 1) {
          next = { left: x - SIZE / 2 - 1, top: y - SIZE / 2 - 1 };
        }
      }
    }
    // Mid drag the handle stays put: losing it would leave the drag hanging.
    if (!next && dragging.current) return;
    setAt((old) =>
      old?.left === next?.left && old?.top === next?.top ? old : next
    );
  };
  useLayoutEffect(place);

  const stop = () => {
    dragging.current = false;
    wanted.current = null;
    setTarget(null);
  };

  useEffect(() => {
    if (!target) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      stop();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [target]);

  /** What a release here would fill, if anything. */
  const read = (x: number, y: number): Target | null => {
    const origin = layer.current;
    const selected = selectedRect(editor);
    if (!origin || !selected) return null;
    const body = tableBodyAt(editor, selected.tablePos);
    const measured = body && measureTable(editor, body, origin);
    if (!measured) return null;
    const { rows, columns } = measured;
    const { top, left, bottom, right } = selected.rect;
    const base = origin.getBoundingClientRect();
    const px = x - base.left;
    const py = y - base.top;
    const box = around(rows, columns, top, left, bottom, right);
    const outX = Math.max(box.left - px, px - box.left - box.width);
    const outY = Math.max(box.top - py, py - box.top - box.height);
    const row = indexAt(rows, "row", py);
    const column = indexAt(columns, "column", px);
    // The header is never filled from below.
    const first = isHeaderRow(selected.table) && top > 0 ? 1 : 0;
    const down = row - bottom + 1;
    const up = top - Math.max(row, first);
    const across = column - right + 1;
    const back = left - column;
    const area = (t: number, l: number, b: number, r: number) => {
      const frame = around(rows, columns, t, l, b, r);
      // The first column's ring stands out to the left; so does this.
      return l > 0
        ? frame
        : {
            ...frame,
            left: frame.left - FIRST_COLUMN_RING_PX,
            width: frame.width + FIRST_COLUMN_RING_PX,
          };
    };
    if (outY >= outX && down > 0) {
      return {
        direction: "down",
        count: down,
        area: area(bottom, left, row + 1, right),
      };
    }
    if (outY >= outX && up > 0) {
      return {
        direction: "up",
        count: up,
        area: area(top - up, left, top, right),
      };
    }
    if (across > 0) {
      return {
        direction: "right",
        count: across,
        area: area(top, right, bottom, column + 1),
      };
    }
    if (back > 0) {
      return {
        direction: "left",
        count: back,
        area: area(top, column, bottom, left),
      };
    }
    return null;
  };

  const move = (event: ReactPointerEvent) => {
    if (!dragging.current || !layer.current) return;
    // The button came up somewhere we could not see.
    if (!(event.buttons & 1)) return stop();
    const moved = Math.hypot(
      event.clientX - from.current.x,
      event.clientY - from.current.y
    );
    if (!wanted.current && moved < DRAG_PX) return;
    const scroller = scrollParentOf(layer.current);
    if (scroller) {
      const view = scroller.getBoundingClientRect();
      if (event.clientY < view.top + EDGE_PX) scroller.scrollTop -= 12;
      else if (event.clientY > view.bottom - EDGE_PX) scroller.scrollTop += 12;
    }
    wanted.current = read(event.clientX, event.clientY);
    setTarget(wanted.current);
  };

  const release = () => {
    const held = dragging.current ? wanted.current : null;
    stop();
    const selected = held && selectedRect(editor);
    if (held && selected) {
      fillFrom(
        editor,
        selected.tablePos,
        selected.rect,
        held.direction,
        held.count
      );
    }
    if (!editor.isDestroyed) editor.view.focus();
  };

  if (!at) return null;
  return (
    <>
      {target && (
        <div
          className="needt-table-fill-area"
          data-direction={target.direction}
          style={target.area}
        />
      )}
      <button
        type="button"
        className="needt-table-fill"
        aria-label="Fill. Drag, or double click to fill down"
        title="Drag to fill, double click to fill down"
        tabIndex={-1}
        style={at}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          // Keeps the focus, and with it the selection, in the page.
          event.preventDefault();
          event.currentTarget.setPointerCapture?.(event.pointerId);
          dragging.current = true;
          wanted.current = null;
          from.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerMove={move}
        onPointerUp={release}
        onPointerCancel={stop}
        onDoubleClick={() => {
          fillToNeighbour(editor);
          if (!editor.isDestroyed) editor.view.focus();
        }}
      />
    </>
  );
}
