"use client";

import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { GripHorizontal, GripVertical, Plus } from "lucide-react";

import { scrollParentOf } from "@/components/pages/phone-bar/bar-logic";
import {
  BottomSheet,
  BottomSheetContent,
  BottomSheetDescription,
  BottomSheetTitle,
} from "@/components/ui/bottom-sheet";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";

import { notify } from "@/lib/notifications";

import { useIsMobile } from "@/hooks/use-is-mobile";

import { FillHandle } from "./FillHandle";
import { SelectPicker } from "./SelectPicker";
import { type MenuCommand, TableMenu } from "./TableMenu";
import { cellDateValue, parseCellDate } from "./cell-values";
import {
  TABLE_NOTICE_EVENT,
  TABLE_REQUEST_EVENT,
  type TableRequest,
  type TableRequestKind,
} from "./table-events";
import {
  type Axis,
  type Box,
  type TableGeometry,
  dropTarget,
  fingerprint,
  firstMovable,
  indexAt,
  measureTable,
  refind,
  tableBodyAt,
  tablePosOf,
} from "./table-geometry";
import { cellAt, columnSpecs, plainCellText } from "./table-model";
import {
  chooseOption,
  deleteColumnAt,
  deleteRowAt,
  duplicateColumn,
  duplicateRow,
  insertColumn,
  insertRow,
  moveColumn,
  moveRow,
  setCellText,
  setColumnType,
  tableLimits,
  updateOption,
} from "./table-ops";

/** How far outside a table the pointer may be and keep its handles. */
const REACH_PX = 28;
/** A press that moves less than this is a click. */
const DRAG_PX = 4;
/** Dragging this close to the edge of the scroller scrolls it. */
const EDGE_PX = 48;

interface Target {
  /** The table's `tbody`: it stays put while positions shift around it. */
  body: HTMLElement;
  row: number;
  column: number;
}

interface Popup extends Target {
  kind: TableRequestKind;
  /** What the row or column held, to notice someone else's change. */
  print: string;
  /** Counts the requests: a new one opens a fresh picker. */
  request?: number;
}

interface Drag {
  axis: Axis;
  from: number;
  to: number | null;
  line: number;
}

const axisOf = (kind: TableRequestKind): Axis =>
  kind === "column" ? "column" : "row";

const style = (box: Box): CSSProperties => ({
  left: box.left,
  top: box.top,
  width: box.width,
  height: box.height,
});

/** True with a mouse or trackpad: handles need a pointer that can hover. */
function useHoverPointer() {
  const [fine, setFine] = useState(false);
  useEffect(() => {
    const query = window.matchMedia?.("(hover: hover) and (pointer: fine)");
    if (!query) return;
    const update = () => setFine(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);
  return fine;
}

/**
 * The handles, "+" edges, menus and cell pickers of the tables on a page. Drawn
 * in a layer over the editor, so none of it is part of the document.
 */
export function TableControls({
  editor,
  container,
}: {
  editor: Editor;
  /** Where menus and popovers mount; the v3 scope passes its layer. */
  container?: HTMLElement | null;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const fine = useHoverPointer();
  const phone = useIsMobile(640);
  const [hover, setHover] = useState<Target | null>(null);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [geometry, setGeometry] = useState<TableGeometry | null>(null);
  const [, setRevision] = useState(0);
  const press = useRef<{
    axis: Axis;
    from: number;
    x: number;
    y: number;
    print: string;
    dragging: boolean;
    to: number | null;
  } | null>(null);
  const swallowClick = useRef(false);
  const requests = useRef(0);

  const target = popup ?? hover;
  const body = target?.body ?? null;

  const measure = useCallback(() => {
    const origin = layer.current;
    const next = body && origin ? measureTable(editor, body, origin) : null;
    // Measured after every render, so keep the old boxes when nothing moved.
    setGeometry((old) =>
      JSON.stringify(old) === JSON.stringify(next) ? old : next
    );
  }, [body, editor]);

  useLayoutEffect(measure);

  // Keep the handles on the table through edits, scrolling and resizing.
  useEffect(() => {
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setRevision((value) => value + 1));
    };
    const changed = ({ transaction }: { transaction: Transaction }) => {
      later();
      if (!transaction.docChanged) return;
      setPopup((open) => {
        if (!open) return open;
        const tablePos = tablePosOf(editor, open.body);
        if (tablePos === null) return null;
        const table = editor.state.doc.nodeAt(tablePos)!;
        const axis = axisOf(open.kind);
        const index = axis === "row" ? open.row : open.column;
        if (!transaction.getMeta("y-sync$")) {
          return { ...open, print: fingerprint(table, axis, index) };
        }
        // Someone else edited: follow the row or column, or let go.
        const found = refind(table, axis, index, open.print);
        if (found < 0) return null;
        return { ...open, [axis]: found };
      });
    };
    editor.on("transaction", changed);
    window.addEventListener("scroll", later, true);
    window.addEventListener("resize", later);
    return () => {
      cancelAnimationFrame(frame);
      editor.off("transaction", changed);
      window.removeEventListener("scroll", later, true);
      window.removeEventListener("resize", later);
    };
  }, [editor]);

  // Menus asked for by the table bar, the cells and the keyboard.
  useEffect(() => {
    const host = layer.current?.parentElement;
    if (!host) return;
    const open = (event: Event) => {
      const request = (event as CustomEvent<TableRequest>).detail;
      const found = tableBodyAt(editor, request.tablePos);
      const table = editor.state.doc.nodeAt(request.tablePos);
      if (!found || !table || !editor.isEditable) return;
      const axis = axisOf(request.kind);
      setPopup({
        kind: request.kind,
        request: (requests.current += 1),
        body: found,
        row: request.row,
        column: request.column,
        print: fingerprint(
          table,
          axis,
          axis === "row" ? request.row : request.column
        ),
      });
    };
    const notice = (event: Event) =>
      notify.warning((event as CustomEvent<string>).detail, {
        dedupeKey: "table",
      });
    host.addEventListener(TABLE_REQUEST_EVENT, open);
    host.addEventListener(TABLE_NOTICE_EVENT, notice);
    return () => {
      host.removeEventListener(TABLE_REQUEST_EVENT, open);
      host.removeEventListener(TABLE_NOTICE_EVENT, notice);
    };
  }, [editor]);

  // Which table, row and column the pointer is over.
  useEffect(() => {
    if (!fine) return;
    let frame = 0;
    const move = (event: PointerEvent) => {
      if (press.current) return;
      const element = event.target as Element | null;
      if (!element || layer.current?.contains(element)) return;
      const { clientX: x, clientY: y } = event;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (editor.isDestroyed) return;
        const wrapper = element.closest?.(".tableWrapper");
        setHover((previous) => {
          let found: HTMLElement | null =
            wrapper && layer.current?.parentElement?.contains(wrapper)
              ? wrapper.querySelector("tbody")
              : null;
          // Just outside the table is still "on" it: the handles are there.
          if (!found && previous?.body.isConnected) {
            const near = previous.body.getBoundingClientRect();
            if (
              x >= near.left - REACH_PX &&
              x <= near.right + REACH_PX &&
              y >= near.top - REACH_PX &&
              y <= near.bottom + REACH_PX
            ) {
              found = previous.body;
            }
          }
          if (!found || !layer.current) return null;
          const measured = measureTable(editor, found, layer.current);
          if (!measured) return null;
          const base = layer.current.getBoundingClientRect();
          const row = indexAt(measured.rows, "row", y - base.top);
          const column = indexAt(measured.columns, "column", x - base.left);
          return previous &&
            previous.body === found &&
            previous.row === row &&
            previous.column === column
            ? previous
            : { body: found, row, column };
        });
      });
    };
    document.addEventListener("pointermove", move);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", move);
    };
  }, [editor, fine]);

  const tablePos = body ? tablePosOf(editor, body) : null;
  const table = tablePos === null ? null : editor.state.doc.nodeAt(tablePos);
  const limits = table ? tableLimits(table) : null;
  const specs = table ? columnSpecs(table) : [];

  const refocus = () => {
    if (!editor.isDestroyed) editor.view.focus();
  };
  const close = () => setPopup(null);

  /* ───────── dragging ───────── */

  const cancelDrag = useCallback(() => {
    press.current = null;
    setDrag(null);
  }, []);

  useEffect(() => {
    if (!drag) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      swallowClick.current = true;
      cancelDrag();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [drag, cancelDrag]);

  const startPress = (
    event: ReactPointerEvent<HTMLButtonElement>,
    axis: Axis,
    from: number
  ) => {
    if (event.button !== 0 || !table) return;
    swallowClick.current = false;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    press.current = {
      axis,
      from,
      x: event.clientX,
      y: event.clientY,
      print: fingerprint(table, axis, from),
      dragging: false,
      to: null,
    };
  };

  const dragOn = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const held = press.current;
    if (!held || !geometry || !table || !limits || !layer.current) return;
    if (
      !held.dragging &&
      Math.hypot(event.clientX - held.x, event.clientY - held.y) < DRAG_PX
    ) {
      return;
    }
    held.dragging = true;
    const first = firstMovable(table, held.axis);
    // A header stays put and merged cells are never split: nothing to drag.
    if (limits.merged || held.from < first) return;
    const scroller = scrollParentOf(layer.current);
    if (scroller && held.axis === "row") {
      const view = scroller.getBoundingClientRect();
      if (event.clientY < view.top + EDGE_PX) scroller.scrollTop -= 12;
      else if (event.clientY > view.bottom - EDGE_PX) scroller.scrollTop += 12;
    }
    const measured = measureTable(editor, body!, layer.current);
    if (!measured) return;
    const base = layer.current.getBoundingClientRect();
    const drop = dropTarget(
      held.axis === "row" ? measured.rows : measured.columns,
      held.axis,
      held.from,
      held.axis === "row"
        ? event.clientY - base.top
        : event.clientX - base.left,
      first
    );
    held.to = drop?.to ?? null;
    setDrag({
      axis: held.axis,
      from: held.from,
      to: held.to,
      line: drop?.line ?? 0,
    });
  };

  const endPress = () => {
    const held = press.current;
    press.current = null;
    setDrag(null);
    if (!held?.dragging) return;
    swallowClick.current = true;
    if (held.to === null || !body) return;
    const pos = tablePosOf(editor, body);
    if (pos === null) return;
    // Someone else may have changed the table while it was being dragged.
    const from = refind(
      editor.state.doc.nodeAt(pos)!,
      held.axis,
      held.from,
      held.print
    );
    if (from < 0) return;
    const run = held.axis === "row" ? moveRow : moveColumn;
    run(editor, pos, from, held.to + (from - held.from));
    // The handle took the focus; Ctrl+Z has to reach the editor.
    refocus();
  };

  const openFromHandle = (axis: Axis, index: number) => {
    if (swallowClick.current) {
      swallowClick.current = false;
      return;
    }
    if (!body || !table || !hover) return;
    setPopup({
      kind: axis,
      body,
      row: axis === "row" ? index : hover.row,
      column: axis === "column" ? index : hover.column,
      print: fingerprint(table, axis, index),
    });
  };

  const handle = (axis: Axis, index: number) => ({
    type: "button" as const,
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) =>
      startPress(event, axis, index),
    onPointerMove: dragOn,
    onPointerUp: endPress,
    onPointerCancel: cancelDrag,
    onClick: () => openFromHandle(axis, index),
  });

  /* ───────── what is drawn ───────── */

  const frame = geometry?.frame;
  const rowBox = geometry && target ? geometry.rows[target.row] : undefined;
  const columnBox =
    geometry && target ? geometry.columns[target.column] : undefined;
  const inFrame = (x: number) =>
    !!frame && x >= frame.left - 1 && x <= frame.left + frame.width + 1;
  const columnName =
    (limits?.headerRow && target
      ? table?.firstChild?.maybeChild(target.column)?.textContent.trim()
      : "") || String((target?.column ?? 0) + 1);

  const menuAnchor = (): CSSProperties => {
    if (!frame || !popup) return {};
    if (popup.kind === "row" && rowBox) {
      return style({ ...rowBox, left: frame.left, width: 1 });
    }
    if (popup.kind === "column" && columnBox && geometry) {
      return style({ ...columnBox, height: geometry.rows[0]?.height ?? 0 });
    }
    if (rowBox && columnBox) {
      return style({
        left: columnBox.left,
        top: rowBox.top,
        width: columnBox.width,
        height: rowBox.height,
      });
    }
    return {};
  };

  const runCommand = (command: MenuCommand) => {
    if (!popup || tablePos === null) return;
    const rows = popup.kind === "row";
    const index = rows ? popup.row : popup.column;
    const insert = rows ? insertRow : insertColumn;
    const duplicate = rows ? duplicateRow : duplicateColumn;
    const shift = rows ? moveRow : moveColumn;
    const remove = rows ? deleteRowAt : deleteColumnAt;
    close();
    if (command === "insertBefore") insert(editor, tablePos, index);
    else if (command === "insertAfter") insert(editor, tablePos, index + 1);
    else if (command === "duplicate") duplicate(editor, tablePos, index);
    else if (command === "moveBefore") {
      shift(editor, tablePos, index, index - 1);
    } else if (command === "moveAfter") {
      shift(editor, tablePos, index, index + 1);
    } else remove(editor, tablePos, index);
  };

  const cell =
    popup && tablePos !== null
      ? cellAt(editor.state.doc, tablePos, popup.row, popup.column)
      : null;
  const cellText = cell ? (plainCellText(cell.cell)?.trim() ?? "") : "";

  const picker =
    popup?.kind === "select" && tablePos !== null && specs[popup.column] ? (
      <SelectPicker
        spec={specs[popup.column]}
        value={cellText}
        onChoose={(label) => {
          close();
          chooseOption(editor, tablePos, popup.row, popup.column, label);
          if (phone) refocus();
        }}
        onUpdate={(label, next) =>
          updateOption(editor, tablePos, popup.column, label, next)
        }
      />
    ) : null;

  const showHandles = fine && !popup && !!hover && !!geometry && !!limits;

  return (
    <div
      ref={layer}
      className="needt-table-controls"
      data-dragging={drag ? drag.axis : undefined}
    >
      {fine && !popup && !drag && <FillHandle editor={editor} layer={layer} />}
      {showHandles && rowBox && frame && (
        <button
          {...handle("row", hover.row)}
          className="needt-table-handle"
          data-axis="row"
          aria-label={`Row ${hover.row + 1} options`}
          title={
            limits.merged
              ? "Split merged cells to move rows"
              : "Drag to move, click for options"
          }
          style={{
            // Clear of the first column's text, which starts at the table edge.
            left: frame.left - 16,
            top: rowBox.top + rowBox.height / 2 - 11,
          }}
        >
          <GripVertical className="h-3 w-3" />
        </button>
      )}
      {showHandles &&
        columnBox &&
        frame &&
        inFrame(columnBox.left + columnBox.width / 2) && (
          <button
            {...handle("column", hover.column)}
            className="needt-table-handle"
            data-axis="column"
            aria-label={`Column ${columnName} options`}
            title={
              limits.merged
                ? "Split merged cells to move columns"
                : "Drag to move, click for options"
            }
            style={{
              left: columnBox.left + columnBox.width / 2 - 11,
              top: frame.top - 7,
            }}
          >
            <GripHorizontal className="h-3 w-3" />
          </button>
        )}
      {showHandles && !drag && frame && (
        <>
          <button
            type="button"
            className="needt-table-add"
            data-axis="column"
            aria-label="Add column"
            title="Add column"
            style={{
              left: frame.left + frame.width + 6,
              top: frame.top,
              height: frame.height,
            }}
            onClick={() => {
              insertColumn(editor, tablePos!, limits.columns);
              // Ctrl+Z right after the click has to reach the editor.
              refocus();
            }}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            className="needt-table-add"
            data-axis="row"
            aria-label="Add row"
            title="Add row"
            style={{
              left: frame.left,
              top: frame.top + frame.height + 3,
              width: frame.width,
            }}
            onClick={() => {
              insertRow(editor, tablePos!, limits.rows);
              // Ctrl+Z right after the click has to reach the editor.
              refocus();
            }}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </>
      )}
      {drag && drag.to !== null && frame && (
        <div
          className="needt-table-drop"
          data-axis={drag.axis}
          style={
            drag.axis === "row"
              ? { left: frame.left, top: drag.line - 1, width: frame.width }
              : { left: drag.line - 1, top: frame.top, height: frame.height }
          }
        />
      )}

      {(popup?.kind === "row" || popup?.kind === "column") && limits && (
        <TableMenu
          axis={popup.kind}
          limits={limits}
          index={popup.kind === "row" ? popup.row : popup.column}
          type={specs[popup.column]?.type ?? "text"}
          anchor={menuAnchor()}
          container={container}
          onCommand={runCommand}
          onType={(type) => {
            close();
            setColumnType(editor, tablePos!, popup.column, type);
          }}
          onClose={close}
          onReturnFocus={refocus}
        />
      )}

      {picker && !phone && (
        <Popover open onOpenChange={(open) => !open && close()}>
          <PopoverAnchor asChild>
            <span
              className="needt-table-anchor"
              style={menuAnchor()}
              aria-hidden="true"
            />
          </PopoverAnchor>
          <PopoverContent
            align="start"
            container={container}
            className="needt-table-overlay w-64 p-1.5"
            aria-label="Labels"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              refocus();
            }}
          >
            {picker}
          </PopoverContent>
        </Popover>
      )}
      {picker && phone && (
        <BottomSheet open onOpenChange={(open) => !open && close()}>
          <BottomSheetContent
            container={container}
            className="needt-table-overlay"
          >
            <BottomSheetTitle>Label</BottomSheetTitle>
            <BottomSheetDescription className="sr-only">
              Choose, create or edit a label.
            </BottomSheetDescription>
            <div className="mt-3">{picker}</div>
          </BottomSheetContent>
        </BottomSheet>
      )}

      {popup?.kind === "date" && cell && (
        <CellDate
          // Not the cell's position: typing above the table moves that.
          key={popup.request}
          value={parseCellDate(cellText)}
          anchor={menuAnchor()}
          container={container}
          onChange={(date) =>
            setCellText(editor, cell.cellPos, date ? cellDateValue(date) : "")
          }
          onClose={() => {
            close();
            refocus();
          }}
        />
      )}
    </div>
  );
}

/**
 * The app's date picker over a cell: its trigger sits there unseen and is
 * pressed at once; when the picker closes, so does this.
 */
function CellDate({
  value,
  anchor,
  container,
  onChange,
  onClose,
}: {
  value: Date | null;
  anchor: CSSProperties;
  container?: HTMLElement | null;
  onChange: (date: Date | null) => void;
  onClose: () => void;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const done = useRef(onClose);
  done.current = onClose;
  useEffect(() => {
    let trigger: HTMLButtonElement | null | undefined;
    const watch = new MutationObserver(() => {
      if (trigger?.getAttribute("data-state") === "closed") done.current();
    });
    // A frame later: the picker has settled on its desktop or phone trigger.
    const frame = requestAnimationFrame(() => {
      trigger = host.current?.querySelector("button");
      if (!trigger) return;
      trigger.click();
      watch.observe(trigger, {
        attributes: true,
        attributeFilter: ["data-state"],
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
    };
  }, []);
  return (
    <span ref={host} className="needt-table-date-anchor" style={anchor}>
      <DatePicker
        value={value}
        onChange={onChange}
        ariaLabel="Cell date"
        container={container}
        contentClassName="needt-table-overlay"
      />
    </span>
  );
}
