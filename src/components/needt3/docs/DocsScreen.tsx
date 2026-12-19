"use client";

import {
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useRouter } from "next/navigation";

import {
  LuArrowDown,
  LuArrowUp,
  LuCheck,
  LuChevronLeft,
  LuCircleCheck,
  LuCopy,
  LuEllipsis,
  LuFolder,
  LuLayers,
  LuLayoutTemplate,
  LuList,
  LuPlus,
  LuSlidersHorizontal,
  LuStar,
  LuTrash2,
  LuX,
} from "react-icons/lu";

import { newDate } from "@/lib/date-utils";
import { BUILTIN_TEMPLATES } from "@/lib/needt3/builtin-templates";
import { useDocs, useDuplicateDoc } from "@/lib/needt3/hooks/docs";
import { type BulkDocOp, useBulkDocs } from "@/lib/needt3/hooks/docs-bulk";
import {
  useCreateFromBuiltin,
  useCreateFromTemplate,
  useTemplates,
} from "@/lib/needt3/hooks/places";
import { useProjects } from "@/lib/needt3/hooks/projects";
import type { V3Doc } from "@/lib/needt3/map";
import { notify } from "@/lib/notifications";

import { useNeedt3Ui } from "@/store/needt3-ui";

import { AI_NOTE_CLASS, AiMark } from "../AiMark";
import { type CtxRow, registerCtx } from "../ctx/registry";
import { useExit } from "../ctx/useExit";
import { ShareSheet } from "../document/ShareSheet";
import { Button, IconButton } from "../ds";
import { Art } from "../menu/Art";
import { RichMenu } from "../menu/RichMenu";
import { StScreen } from "../states/StScreen";
import { StSkeleton } from "../states/StSkeleton";
import { DocFolders } from "./DocFolders";
import { DocMiniature } from "./DocMini";
import { DcCover, DocThumb, docsCopy, useDocTokens } from "./DocParts";
import { RenameDocSheet } from "./RenameDocSheet";
import { backdropVars } from "./backdrop";
import { UNSORTED, groupDocs, hasFolders, openGroup } from "./folders";
import { ageLabel } from "./labels";
import {
  DOC_FILTERS,
  clickSelection,
  filterDocs,
  gridKeyAction,
  pinnedFirst,
  reorderPositions,
} from "./list-model";
import { docActions } from "./menu-model";
import {
  DOC_SORTS,
  type DocSort,
  type DocSortKey,
  dirLabel,
  sortDocs,
} from "./sort";
import { type TokenReader, fontOf, pageVars, styleOf } from "./style";
import {
  docHref,
  downloadMarkdown,
  pdfHref,
  useDocActions,
} from "./useDocActions";
import type { DocsController, DocsView } from "./useDocsController";

const copy = docsCopy;

/** The words of the grid's quick functions (filter, select, bulk bar). */
const W = {
  show: "Show",
  pinnedTop: "Pinned on top",
  select: "Select",
  selected: (n: number) => (n === 1 ? "1 selected" : `${n} selected`),
  pin: "Pin",
  unpin: "Unpin",
  move: "Move",
  duplicate: "Duplicate",
  trash: "Trash",
  done: "Done",
  noProject: "No project",
  noneShown: {
    pinned: "No pinned documents. Pin one with its star or P.",
    ai: "No documents written by AI.",
  },
  showAll: "Show all",
  allTemplates: "All templates",
  docs: (n: number) => (n === 1 ? "1 document" : `${n} documents`),
} as const;

/** Drag props a card carries in Manual order. */
interface DragProps {
  draggable: true;
  onDragStart: (e: ReactDragEvent) => void;
  onDragOver: (e: ReactDragEvent) => void;
  onDrop: (e: ReactDragEvent) => void;
  onDragEnd: () => void;
}

/** A click on a card or row: what it means is the screen's to decide. */
type PickHandler = (e: ReactMouseEvent) => void;

const VIEWS: [DocsView, ReactNode, string][] = [
  ["grid", <LuLayoutTemplate key="g" size={16} />, "Grid"],
  ["masonry", <LuLayers key="m" size={16} />, "Cards by length"],
  ["list", <LuList key="l" size={16} />, "List"],
];

/** The desktop's notice: a toast whose one action is Undo. */
const say = (text: string, undo?: () => void | Promise<unknown>) =>
  void notify.success(
    text,
    undo ? { action: { label: "Undo", onClick: () => void undo() } } : undefined
  );

function DocMeta({
  doc,
  project,
  now,
}: {
  doc: V3Doc;
  project: string | null;
  now: number;
}) {
  return (
    <div className="docs-doc-meta-1">
      {project ? (
        <>
          <LuFolder size={14} aria-hidden />
          <span className="docs-doc-meta-2">{project}</span>
          <span className="docs-doc-meta-3">•</span>
        </>
      ) : null}
      <span className="docs-doc-meta-4">
        {copy.DocMeta.updated} {ageLabel(doc.updatedAt, now).toLowerCase()}
      </span>
    </div>
  );
}

/**
 * Craft's card: the document's backdrop is the frame, its page sits inside
 * in its own colour (cover strip on top) and runs off the bottom edge, so
 * the card reads as the top of the real page.
 */
function DocCard({
  doc,
  read,
  project,
  now,
  masonry,
  selected,
  selecting,
  drag,
  onPick,
  onPin,
}: {
  doc: V3Doc;
  read: TokenReader;
  project: string | null;
  now: number;
  masonry?: boolean;
  selected?: boolean;
  /** Select mode: a click picks the card instead of opening it. */
  selecting?: boolean;
  drag?: DragProps;
  onPick: PickHandler;
  onPin: () => void;
}) {
  const s = styleOf(doc);
  const bd = s.backdrop !== "none";
  const f = fontOf(s.font);
  const pinLabel = doc.isFavorite ? copy.DocCard.unpin : copy.DocCard.pin;
  return (
    <div
      role={selecting ? "checkbox" : "link"}
      aria-checked={selecting ? Boolean(selected) : undefined}
      tabIndex={0}
      onClick={onPick}
      {...drag}
      data-ctx="doc-card"
      data-ctx-id={doc.id}
      data-doc-item=""
      className={
        "docs-card" +
        (bd ? " dc-bd is-on" : "") +
        (masonry ? " is-masonry" : "") +
        (selected ? " is-selected" : "") +
        (selecting ? " is-selecting" : "") +
        (doc.byAi ? ` ${AI_NOTE_CLASS}` : "")
      }
      style={bd ? backdropVars(s.backdrop, read) : undefined}
    >
      {selecting ? (
        <span
          className={"docs-select-mark" + (selected ? " is-on" : "")}
          aria-hidden
        >
          {selected ? <LuCheck size={12} /> : null}
        </span>
      ) : null}
      <div
        className={"dt-themed docs-card-page" + (bd ? " is-on" : "")}
        style={pageVars(s, read)}
      >
        {s.cover ? (
          <div className="docs-doc-card-1">
            <DcCover cover={s.cover} />
          </div>
        ) : null}
        <div
          className={"docs-doc-card-2 docs-doc-card-s1" + (bd ? " is-on" : "")}
        >
          <div className="docs-doc-card-3">
            <div className="docs-doc-card-4">
              <span
                className={
                  "docs-doc-card-5 docs-card-title" +
                  (doc.title ? "" : " is-untitled")
                }
                style={{ fontFamily: f.css }}
                title={doc.title || undefined}
              >
                {doc.byAi ? <AiMark /> : null}
                {doc.title || copy.DocCard.untitled_document}
              </span>
              <span
                className={"docs-doc-card-6" + (doc.isFavorite ? " is-on" : "")}
              >
                <button
                  type="button"
                  className="nx-btn nx-btn-text nx-btn-sm"
                  aria-label={pinLabel}
                  aria-pressed={doc.isFavorite}
                  title={pinLabel}
                  onClick={(e) => {
                    e.stopPropagation();
                    onPin();
                  }}
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  <LuStar size={14} aria-hidden />
                </button>
              </span>
            </div>
            <DocMeta doc={doc} project={project} now={now} />
          </div>
          <div
            className={
              "docs-doc-card-7 docs-doc-card-s2" + (masonry ? " is-on" : "")
            }
          >
            <DocMiniature rows={doc.preview ?? []} />
          </div>
        </div>
      </div>
    </div>
  );
}

function DocList({
  docs,
  read,
  now,
  sort,
  onSort,
  onPick,
  selected,
  selecting,
  dragFor,
}: {
  docs: V3Doc[];
  read: TokenReader;
  now: number;
  sort: DocSort;
  onSort: (key: DocSortKey) => void;
  onPick: (id: string, e: ReactMouseEvent) => void;
  selected: ReadonlySet<string>;
  selecting: boolean;
  dragFor: (id: string) => DragProps | undefined;
}) {
  const cols = "minmax(0, 1fr) 120px 120px 100px";
  const head = (key: DocSortKey, label: string) => {
    const on = sort.key === key;
    return (
      <button
        type="button"
        className={"docs-list-head is-btn" + (on ? " is-sorted" : "")}
        aria-label={on ? `${label}, ${dirLabel(key, sort.dir)}` : label}
        onClick={() => onSort(key)}
      >
        {label}
        {on ? (
          sort.dir === "asc" ? (
            <LuArrowUp size={12} aria-hidden />
          ) : (
            <LuArrowDown size={12} aria-hidden />
          )
        ) : null}
      </button>
    );
  };
  return (
    <div className="docs-dc-style-panel-1">
      <div className="docs-doc-list-1" style={{ gridTemplateColumns: cols }}>
        {head("name", copy.DocList.name)}
        {head("viewed", copy.DocList.last_viewed)}
        {head("updated", copy.DocList.updated)}
        {head("created", copy.DocList.created)}
      </div>
      {docs.map((d) => (
        <div
          key={d.id}
          role={selecting ? "checkbox" : "link"}
          aria-checked={selecting ? selected.has(d.id) : undefined}
          tabIndex={0}
          onClick={(e) => onPick(d.id, e)}
          {...dragFor(d.id)}
          className={
            "nav-row docs-doc-list-2" +
            (selected.has(d.id) ? " is-selected" : "") +
            (d.byAi ? ` ${AI_NOTE_CLASS}` : "")
          }
          data-ctx="doc-card"
          data-ctx-id={d.id}
          data-doc-item=""
          style={{ gridTemplateColumns: cols }}
        >
          <span className="docs-doc-list-3">
            {selecting ? (
              <span
                className={
                  "docs-select-mark is-inline" +
                  (selected.has(d.id) ? " is-on" : "")
                }
                aria-hidden
              >
                {selected.has(d.id) ? <LuCheck size={12} /> : null}
              </span>
            ) : null}
            <DocThumb doc={d} read={read} w={30} h={38} />
            <span className="docs-doc-list-4">
              <span
                className={
                  "docs-doc-list-5 docs-doc-list-s1" + (d.title ? " is-on" : "")
                }
                title={d.title || undefined}
              >
                {d.byAi ? <AiMark /> : null}
                {d.title || copy.DocList.untitled}
              </span>
            </span>
          </span>
          {/* Last viewed is the person's own; a page they never opened shows
              its last update. */}
          <span className="docs-dc-row-4">
            {ageLabel(d.viewedAt ?? d.updatedAt, now)}
          </span>
          <span className="docs-dc-row-4">{ageLabel(d.updatedAt, now)}</span>
          <span className="docs-dc-row-4">{ageLabel(d.createdAt, now)}</span>
        </div>
      ))}
    </div>
  );
}

/** A menu hung under its trigger, closed by a click anywhere else. */
function DropMenu({
  trigger,
  width,
  children,
}: {
  trigger: (open: boolean) => ReactNode;
  width: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [shown, leaving] = useExit(open, 130);
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <span className="docs-drop-menu-1" ref={wrap}>
      <span className="docs-drop-menu-2" onClick={() => setOpen(!open)}>
        {trigger(open)}
      </span>
      {shown ? (
        <div
          role="menu"
          className={
            "nx-pop docs-drop-pop is-right base-menu" +
            (leaving ? " is-leaving" : "")
          }
          style={{ width }}
          onClick={() => setOpen(false)}
        >
          {children}
        </div>
      ) : null}
    </span>
  );
}

function MenuRow({
  icon,
  hint,
  onClick,
  children,
  keepOpen,
}: {
  icon: ReactNode;
  hint?: ReactNode;
  onClick: () => void;
  children: ReactNode;
  keepOpen?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className="menu-row"
      style={{ width: "100%", border: 0 }}
      onClick={(e) => {
        if (keepOpen) e.stopPropagation();
        onClick();
      }}
    >
      <span style={{ display: "flex", width: 14 }}>{icon}</span>
      <span style={{ flex: 1, textAlign: "left" }}>{children}</span>
      {hint}
    </button>
  );
}

/** The page header's own "+" with the page's small create menu. */
function PageAddButton({ onNewDoc }: { onNewDoc: () => void }) {
  const router = useRouter();
  const c = copy.DocsScreen;
  const saved = useTemplates();
  const fromSaved = useCreateFromTemplate();
  const fromBuiltin = useCreateFromBuiltin();
  // Up to four templates one click away: the person's own newest first,
  // then the ones that come with Needt.
  const quick = [
    ...(saved.data ?? []).map((t) => ({
      id: t.id,
      title: t.name,
      make: () => fromSaved.mutateAsync({ templateId: t.id, title: t.name }),
    })),
    ...BUILTIN_TEMPLATES.map((t) => ({
      id: t.id,
      title: t.title,
      make: () => fromBuiltin.mutateAsync({ builtinId: t.id, title: t.title }),
    })),
  ].slice(0, 4);
  const runTemplate = (make: () => Promise<{ result: V3Doc | null }>) =>
    void make()
      .then(({ result }) => {
        if (result) router.push(docHref(result.id));
      })
      .catch(() => undefined);
  return (
    <RichMenu
      width={312}
      trigger={(open) => (
        <button
          type="button"
          aria-label={c.new_document}
          title={open ? undefined : c.new_document}
          aria-expanded={open}
          data-page-add=""
          className="nx-btn nx-btn-secondary page-add"
        >
          <LuPlus size={18} aria-hidden />
        </button>
      )}
      items={[
        {
          art: "doc",
          title: c.new_doc,
          sub: c.start_something_new,
          kbd: "N",
          onClick: onNewDoc,
        },
        //todo: New Folder is hidden: it needs a v3 folder flow (PageFolder
        // exists, no v3 UI). Add `{ art: "folder", title: c.new_folder,
        // sub: c.keep_things_tidy, onClick }` back with that flow.
        {
          art: "template",
          title: c.from_template,
          sub: c.save_time_with_templates,
          onClick: () => router.push("/templates"),
        },
        ...(quick.length
          ? [
              { sep: true } as const,
              ...quick.map((t) => ({
                art: "template" as const,
                compact: true,
                title: t.title,
                onClick: () => runTemplate(t.make),
              })),
            ]
          : []),
      ]}
    />
  );
}

/** How many cards sit on the first row of the grid (1 for the list). */
function columnsOf(root: HTMLElement | null): number {
  const items = root
    ? Array.from(root.querySelectorAll<HTMLElement>("[data-doc-item]"))
    : [];
  if (items.length < 2) return 1;
  const top = items[0].getBoundingClientRect().top;
  const n = items.findIndex(
    (el) => Math.abs(el.getBoundingClientRect().top - top) > 2
  );
  return n < 0 ? items.length : n;
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** The docs grid (prototype DocsScreen.jsx `DocsScreen` 476). */
export function DocsScreen({ ctl }: { ctl: DocsController }) {
  const router = useRouter();
  const query = useDocs();
  const projects = useProjects();
  const read = useDocTokens();
  const act = useDocActions(say);
  const bulk = useBulkDocs();
  const dup = useDuplicateDoc();
  const pin = act.pin;
  const [renaming, setRenaming] = useState<V3Doc | null>(null);
  const [sharing, setSharing] = useState<V3Doc | null>(null);
  const lastShared = useRef<V3Doc | null>(null);
  if (sharing) lastShared.current = sharing;
  const shareDoc = sharing ?? lastShared.current;
  const openSettings = useNeedt3Ui((s) => s.openSettings);
  // The sort and the create guard live above the face switch (DocsFace);
  // the stored sort is read after mount (no SSR mismatch).
  const { sort, setSort, refreshSort, view, setView, filter, pinnedTop } = ctl;
  useEffect(() => refreshSort(), [refreshSort]);
  const now = newDate().getTime();
  const manual = sort.key === "manual";

  const mine = useMemo(
    () => (query.data ?? []).filter((d) => !d.trashedAt),
    [query.data]
  );
  const groups = useMemo(
    () => groupDocs(mine, projects.data ?? []),
    [mine, projects.data]
  );
  // The groups need the projects: wait for them rather than flash the flat
  // list; if they fail to load, the flat list is the fallback.
  const waiting = projects.isPending && mine.length > 0;
  const folderMode = !projects.isPending && !projects.isError;
  // The top level is folders when the pages sit in more than one group; one
  // folder opens at once into its list. A folder that emptied is gone. A
  // filter searches every folder, so it shows one flat list.
  const topLevel = folderMode && hasFolders(groups) && filter === "all";
  const group = topLevel ? openGroup(groups, ctl.folder) : null;
  // New doc inside a project's folder is born in that project.
  const folderProject = group && group.key !== UNSORTED ? group.key : null;
  const atFolders = topLevel && !group;
  const shown = useMemo(() => {
    const sorted = sortDocs(
      filterDocs(group ? group.docs : mine, filter),
      sort
    );
    // Manual is the person's own order: pinned documents do not jump it.
    return pinnedTop && !manual ? pinnedFirst(sorted) : sorted;
  }, [group, mine, filter, sort, pinnedTop, manual]);
  const projectName = useMemo(() => {
    const names = new Map(
      (projects.data ?? []).map((p) => [p.id, p.name] as const)
    );
    return (d: V3Doc) =>
      d.projectId ? (names.get(d.projectId) ?? null) : null;
  }, [projects.data]);

  const open = (id: string) => router.push(docHref(id));
  const openPdf = (id: string) => router.push(pdfHref(id));
  const newDoc = () => ctl.newDoc("", folderProject);

  // ── multi-select ──
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const anchor = useRef<string | null>(null);
  const selecting = selectMode || selected.size > 0;
  const shownIds = useMemo(() => shown.map((d) => d.id), [shown]);
  // A document that left the list (trashed, filtered out) leaves the selection.
  useEffect(() => {
    setSelected((cur) => {
      const keep = new Set([...cur].filter((id) => shownIds.includes(id)));
      return keep.size === cur.size ? cur : keep;
    });
  }, [shownIds]);
  const clearSelection = useCallback(() => {
    setSelected(new Set());
    setSelectMode(false);
    anchor.current = null;
  }, []);
  const pick = (id: string, e: ReactMouseEvent) => {
    const add = e.metaKey || e.ctrlKey || e.shiftKey;
    if (!selecting && !add) {
      open(id);
      return;
    }
    e.preventDefault();
    setSelected((cur) =>
      clickSelection(cur, shownIds, id, anchor.current, e.shiftKey)
    );
    anchor.current = id;
  };
  const picked = shown.filter((d) => selected.has(d.id));

  /** Run bulk ops with one notice and one Undo. */
  const runBulkAsync = (ops: BulkDocOp[], text: (changed: number) => string) =>
    bulk
      .mutateAsync({ ops })
      .then(({ result, undo }) => {
        if (result.failed.length) {
          notify.error(`${W.docs(result.failed.length)} could not be changed.`);
        }
        if (result.updated.length) say(text(result.updated.length), undo);
      })
      .catch(() => undefined);
  const runBulk = (ops: BulkDocOp[], text: (changed: number) => string) =>
    void runBulkAsync(ops, text);
  const bulkPin = (docs: V3Doc[]) => {
    const allPinned = docs.every((d) => d.isFavorite);
    runBulk(
      [{ action: allPinned ? "unpin" : "pin", ids: docs.map((d) => d.id) }],
      (n) => `${allPinned ? "Unpinned" : "Pinned"} ${W.docs(n)}`
    );
  };
  const bulkMove = (docs: V3Doc[], projectId: string | null, name?: string) =>
    runBulk([{ action: "move", ids: docs.map((d) => d.id), projectId }], (n) =>
      projectId
        ? `Moved ${W.docs(n)} to ${name ?? "the project"}`
        : `Took ${W.docs(n)} out of their project`
    );
  const bulkTrash = (docs: V3Doc[]) => {
    runBulk(
      [{ action: "trash", ids: docs.map((d) => d.id) }],
      (n) => `${W.docs(n)} moved to Trash`
    );
    clearSelection();
  };
  // One copy at a time: parallel creates would race for the same position
  // and each failure would raise its own notice.
  const bulkDuplicate = (docs: V3Doc[]) =>
    void (async () => {
      const undos: (() => Promise<unknown>)[] = [];
      for (const d of docs) {
        try {
          undos.push((await dup.mutateAsync({ id: d.id })).undo);
        } catch {
          // the hook has said so; the rest still copy
        }
      }
      if (undos.length)
        say(`Duplicated ${W.docs(undos.length)}`, () =>
          Promise.all(undos.map((u) => u()))
        );
    })();

  // ── Manual order: drag, or Alt+arrows ──
  // Fast Alt+arrows outrun the cache: each move starts from the order the
  // last one left (localPos), and the writes go out one at a time, in order,
  // so a later move never lands before an earlier one.
  const localPos = useRef<Record<string, number>>({});
  const reorderQueue = useRef<Promise<unknown>>(Promise.resolve());
  const reorderPending = useRef(0);
  const liveOrder = () =>
    shown
      .map((d) => ({
        id: d.id,
        position: localPos.current[d.id] ?? d.position,
      }))
      .sort((x, y) => (x.position ?? 0) - (y.position ?? 0));
  /** `to` is an index in the live order, or a step from where `id` is now. */
  const reorder = (id: string, to: { index: number } | { by: number }) => {
    const list = liveOrder();
    const from = list.findIndex((d) => d.id === id);
    if (from < 0) return;
    const target = "index" in to ? to.index : from + to.by;
    const positions = reorderPositions(list, id, target);
    const ids = Object.keys(positions);
    if (!ids.length) return;
    Object.assign(localPos.current, positions);
    reorderPending.current += 1;
    reorderQueue.current = reorderQueue.current
      .then(() =>
        runBulkAsync([{ action: "reorder", ids, positions }], () => "Moved")
      )
      .finally(() => {
        reorderPending.current -= 1;
        if (!reorderPending.current) localPos.current = {};
      });
  };
  const dragId = useRef<string | null>(null);
  const dragFor = (id: string): DragProps | undefined =>
    manual && !selecting
      ? {
          draggable: true,
          onDragStart: (e) => {
            dragId.current = id;
            e.dataTransfer.effectAllowed = "move";
            // Firefox starts a drag only with data set.
            e.dataTransfer.setData("text/plain", id);
          },
          onDragOver: (e) => {
            if (dragId.current) e.preventDefault();
          },
          onDrop: (e) => {
            e.preventDefault();
            const from = dragId.current;
            dragId.current = null;
            if (from && from !== id)
              reorder(from, {
                index: liveOrder().findIndex((d) => d.id === id),
              });
          },
          // A drag cancelled with Esc or dropped outside leaves no stale id.
          onDragEnd: () => {
            dragId.current = null;
          },
        }
      : undefined;

  // ── keyboard ──
  const gridRef = useRef<HTMLDivElement>(null);
  const focusDoc = (id: string | undefined) => {
    if (!id) return;
    Array.from(
      gridRef.current?.querySelectorAll<HTMLElement>("[data-doc-item]") ?? []
    )
      .find((el) => el.getAttribute("data-ctx-id") === id)
      ?.focus();
  };
  const onGridKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (isTyping(e.target)) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>(
      "[data-doc-item]"
    );
    const id = el?.getAttribute("data-ctx-id") ?? null;
    const index = id ? shownIds.indexOf(id) : -1;
    const a = gridKeyAction(
      e,
      Math.max(0, index),
      shown.length,
      view === "list" ? 1 : columnsOf(gridRef.current),
      manual
    );
    if (!a) return;
    const d = index >= 0 ? shown[index] : null;
    // A few work without a focused document; the rest need one.
    if (a.kind === "new") newDoc();
    else if (a.kind === "select-all") {
      // At the folders the documents are not on screen: nothing to select.
      if (atFolders) return;
      setSelected(new Set(shownIds));
      setSelectMode(true);
    } else if (a.kind === "clear") {
      if (!selecting) return;
      clearSelection();
    } else if (!d) return;
    else if (a.kind === "move") focusDoc(shownIds[a.to]);
    else if (a.kind === "reorder") {
      reorder(d.id, { by: a.to - index });
      requestAnimationFrame(() => focusDoc(d.id));
    } else if (a.kind === "open") {
      if (a.newTab) window.open(docHref(d.id), "_blank", "noopener");
      else if (selecting) {
        setSelected((cur) =>
          clickSelection(cur, shownIds, d.id, anchor.current, false)
        );
        anchor.current = d.id;
      } else open(d.id);
    } else if (a.kind === "toggle-select") {
      setSelected((cur) =>
        clickSelection(cur, shownIds, d.id, anchor.current, false)
      );
      anchor.current = d.id;
    } else {
      // Pin, duplicate, trash and copy act on the selection when the focused
      // document is in it, else on that document alone.
      const many = selected.has(d.id) && picked.length > 1 ? picked : null;
      if (a.kind === "rename") setRenaming(d);
      else if (a.kind === "pin") {
        if (many) bulkPin(many);
        else pin(d);
      } else if (a.kind === "duplicate") {
        if (many) bulkDuplicate(many);
        else act.duplicate(d);
      } else if (a.kind === "trash") {
        const next = shownIds[index + 1] ?? shownIds[index - 1];
        if (many) bulkTrash(many);
        else act.trash(d);
        requestAnimationFrame(() => focusDoc(next));
      } else if (a.kind === "copy-link") {
        if (window.getSelection()?.toString()) return;
        act.copyLink(d);
      }
    }
    e.preventDefault();
  };

  // Keys with nothing focused (after a click on the empty grid, or on
  // arrival): arrows step into the documents, Esc, ⌘A and Delete reach the
  // selection. N stays with the grid: "n t" is the app's New task.
  const pageKeys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  pageKeys.current = (e) => {
    if (e.defaultPrevented || atFolders) return;
    const t = e.target;
    if (t && t !== document.body && t !== document.documentElement) return;
    // An open sheet or menu owns the keys, even with its focus lost.
    if (document.querySelector('[role="dialog"], [role="menu"]')) return;
    const mod = e.metaKey || e.ctrlKey;
    if (
      [
        "ArrowDown",
        "ArrowUp",
        "ArrowLeft",
        "ArrowRight",
        "Home",
        "End",
      ].includes(e.key) &&
      !mod &&
      !e.altKey
    ) {
      const first =
        e.key === "End" ? shown[shown.length - 1] : (picked[0] ?? shown[0]);
      if (!first) return;
      e.preventDefault();
      focusDoc(first.id);
    } else if (e.key === "Escape" && selecting) {
      e.preventDefault();
      clearSelection();
    } else if (mod && !e.altKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSelected(new Set(shownIds));
      setSelectMode(true);
    } else if (
      picked.length &&
      (e.key === "Delete" || (mod && e.key === "Backspace"))
    ) {
      e.preventDefault();
      bulkTrash(picked);
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => pageKeys.current(e);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // The bar centres on the documents, not on the window (the sidebar takes
  // the left of it). One measure when it opens and one per window resize.
  const [barX, setBarX] = useState<number | null>(null);
  useEffect(() => {
    if (!selecting) return;
    const measure = () => {
      const r = gridRef.current?.getBoundingClientRect();
      setBarX(r && r.width ? Math.round(r.left + r.width / 2) : null);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [selecting]);

  // Right-click on a card or a list row.
  const live = useRef({
    docs: mine,
    act,
    open,
    projects: projects.data ?? [],
    setRenaming,
    setSharing,
    openPdf,
    picked,
    bulkPin,
    bulkMove,
    bulkDuplicate,
    bulkTrash,
  });
  live.current = {
    docs: mine,
    act,
    open,
    projects: projects.data ?? [],
    setRenaming,
    setSharing,
    openPdf,
    picked,
    bulkPin,
    bulkMove,
    bulkDuplicate,
    bulkTrash,
  };
  useEffect(
    () =>
      registerCtx("doc-card", ({ id }) => {
        const { docs, act: a, open: o, projects: ps, ...ui } = live.current;
        const d = docs.find((x) => x.id === id);
        if (!d) return null;
        // A right-click inside a selection of several acts on all of them.
        const many =
          ui.picked.length > 1 && ui.picked.some((x) => x.id === d.id)
            ? ui.picked
            : null;
        if (many) {
          const n = many.length;
          const allPinned = many.every((x) => x.isFavorite);
          return [
            [
              { label: W.selected(n), tone: "title" as const },
              {
                label: `${allPinned ? W.unpin : W.pin} ${W.docs(n)}`,
                run: () => ui.bulkPin(many),
              },
              {
                label: `${W.move} ${W.docs(n)}…`,
                hint: "›",
                sub: [
                  { label: W.noProject, run: () => ui.bulkMove(many, null) },
                  ...ps.map((p) => ({
                    label: p.name,
                    run: () => ui.bulkMove(many, p.id, p.name),
                  })),
                ],
              },
              {
                label: `${W.duplicate} ${W.docs(n)}`,
                run: () => ui.bulkDuplicate(many),
              },
            ],
            [
              {
                label: `Move ${W.docs(n)} to Trash`,
                tone: "danger" as const,
                run: () => ui.bulkTrash(many),
              },
            ],
          ];
        }
        const move: CtxRow[] = [
          {
            label: W.noProject,
            hint: d.projectId ? undefined : "✓",
            run: () => a.moveTo(d, null),
          },
          ...ps.map((p) => ({
            label: p.name,
            hint: d.projectId === p.id ? "✓" : undefined,
            run: () => a.moveTo(d, p.id, p.name),
          })),
        ];
        const run: Record<string, () => void> = {
          open: () => o(d.id),
          "open-new-tab": () =>
            void window.open(docHref(d.id), "_blank", "noopener"),
          rename: () => ui.setRenaming(d),
          pin: () => a.pin(d),
          duplicate: () => a.duplicate(d),
          share: () => ui.setSharing(d),
          "copy-link": () => a.copyLink(d),
          "export-md": () => downloadMarkdown(d.id),
          "export-pdf": () => ui.openPdf(d.id),
          trash: () => a.trash(d),
        };
        const keys: Record<string, string> = {
          "open-new-tab": "⌘↵",
          rename: "F2",
          pin: "P",
          duplicate: "⌘D",
          "copy-link": "⌘C",
          trash: "⌘⌫",
        };
        const groups: CtxRow[][] = [];
        for (const spec of docActions(d, { phone: false, canExport: true })) {
          (groups[spec.group] ??= []).push(
            spec.id === "move"
              ? { label: spec.label + "…", hint: "›", sub: move }
              : {
                  label: spec.label,
                  hint: keys[spec.id],
                  tone: spec.danger ? "danger" : undefined,
                  run: run[spec.id],
                }
          );
        }
        return groups.filter(Boolean);
      }),
    []
  );

  const c = copy.DocsScreen;
  const allPinned = picked.length > 0 && picked.every((d) => d.isFavorite);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-v3-screen="docs">
      {/* Craft's header: [+] title … view switcher and a ⋯ menu. Search is
          the top bar's ⌘K, so the grid has no field of its own. */}
      <header className="docs-docs-screen-1">
        <PageAddButton onNewDoc={newDoc} />
        <h1 className="docs-docs-screen-2">
          {group ? group.label : c.documents}
        </h1>
        {atFolders ? null : (
          <span className="docs-docs-screen-3">
            {VIEWS.map(([id, icon, label]) => (
              <button
                key={id}
                type="button"
                className={
                  "docs-docs-screen-4 docs-docs-screen-s1" +
                  (view === id ? " is-on" : "")
                }
                aria-label={label}
                title={label}
                aria-pressed={view === id}
                onClick={() => setView(id)}
              >
                {icon}
              </button>
            ))}
          </span>
        )}
        <DropMenu
          width={232}
          trigger={(isOpen) => (
            <button
              type="button"
              aria-label={c.more}
              aria-expanded={isOpen}
              data-docs-more=""
              className="nx-btn nx-btn-secondary docs-raised-round"
            >
              <LuEllipsis size={18} aria-hidden />
            </button>
          )}
        >
          {atFolders ? null : (
            <>
              <span
                className="base-meta"
                style={{ display: "block", padding: "6px 8px 2px" }}
              >
                {copy.SortMenuItems.sort_by}
              </span>
              {DOC_SORTS.map(([id, label]) => {
                const on = sort.key === id;
                return (
                  <MenuRow
                    key={id}
                    keepOpen
                    icon={on ? <LuCheck size={14} aria-hidden /> : null}
                    hint={
                      on && id !== "manual" ? (
                        <span
                          className="docs-sort-arrow"
                          aria-label={dirLabel(id, sort.dir)}
                        >
                          {sort.dir === "asc" ? (
                            <LuArrowUp size={13} aria-hidden />
                          ) : (
                            <LuArrowDown size={13} aria-hidden />
                          )}
                        </span>
                      ) : undefined
                    }
                    onClick={() => setSort(id)}
                  >
                    {label}
                  </MenuRow>
                );
              })}
              {manual ? null : (
                <MenuRow
                  keepOpen
                  icon={pinnedTop ? <LuCheck size={14} aria-hidden /> : null}
                  onClick={() => ctl.setPinnedTop(!pinnedTop)}
                >
                  {W.pinnedTop}
                </MenuRow>
              )}
              <span className="base-menu-sep" aria-hidden />
            </>
          )}
          <span
            className="base-meta"
            style={{ display: "block", padding: "6px 8px 2px" }}
          >
            {W.show}
          </span>
          {DOC_FILTERS.map(([id, label]) => (
            <MenuRow
              key={id}
              keepOpen
              icon={filter === id ? <LuCheck size={14} aria-hidden /> : null}
              onClick={() => ctl.setFilter(id)}
            >
              {label}
            </MenuRow>
          ))}
          <span className="base-menu-sep" aria-hidden />
          {atFolders ? null : (
            <MenuRow
              icon={<LuCircleCheck size={14} aria-hidden />}
              hint={<span className="base-meta">X</span>}
              onClick={() => setSelectMode(true)}
            >
              {W.select}
            </MenuRow>
          )}
          {/* //todo: Show daily notes and Import are mocks in the prototype;
              they come back with daily notes and an import route. */}
          <MenuRow
            icon={<LuSlidersHorizontal size={14} aria-hidden />}
            onClick={() => openSettings()}
          >
            {c.settings}
          </MenuRow>
        </DropMenu>
      </header>
      <StScreen query={query} kind="grid" screen="docs">
        <div
          ref={gridRef}
          className={
            "scroll-inner docs-docs-screen-6 min-h-0 flex-1" +
            (selecting ? " is-selecting" : "")
          }
          onKeyDown={onGridKey}
        >
          {group ? (
            <button
              type="button"
              className="nx-btn nx-btn-text nx-btn-sm"
              data-docs-back=""
              onClick={() => ctl.setFolder(null)}
            >
              <LuChevronLeft size={14} aria-hidden />
              {c.documents}
            </button>
          ) : null}
          {mine.length === 0 ? (
            <div className="docs-docs-screen-7" data-docs-empty="">
              <Art name="doc" size={56} />
              <span className="docs-docs-screen-8">
                {c.no_documents_yet_start_one_and_it_shows_}
              </span>
              <button
                type="button"
                className="nx-btn nx-btn-primary"
                onClick={newDoc}
              >
                <LuPlus size={15} aria-hidden />
                {c.new_doc_2}
              </button>
            </div>
          ) : waiting ? (
            <div data-st-state="loading">
              <StSkeleton kind="grid" />
            </div>
          ) : atFolders ? (
            <DocFolders
              groups={groups}
              now={now}
              onOpen={(key) => ctl.setFolder(key)}
            />
          ) : shown.length === 0 && filter !== "all" ? (
            <div className="docs-docs-screen-7" data-docs-filtered="">
              <span className="docs-docs-screen-8">{W.noneShown[filter]}</span>
              <button
                type="button"
                className="nx-btn nx-btn-secondary"
                onClick={() => ctl.setFilter("all")}
              >
                {W.showAll}
              </button>
            </div>
          ) : view === "list" ? (
            <DocList
              docs={shown}
              read={read}
              now={now}
              sort={sort}
              onSort={setSort}
              onPick={pick}
              selected={selected}
              selecting={selecting}
              dragFor={dragFor}
            />
          ) : view === "masonry" ? (
            <div className="dc-masonry docs-docs-screen-9">
              {shown.map((d) => (
                <DocCard
                  key={d.id}
                  doc={d}
                  read={read}
                  project={projectName(d)}
                  now={now}
                  masonry
                  selected={selected.has(d.id)}
                  selecting={selecting}
                  drag={dragFor(d.id)}
                  onPick={(e) => pick(d.id, e)}
                  onPin={() => pin(d)}
                />
              ))}
            </div>
          ) : (
            <div className="dc-grid docs-docs-screen-10">
              {shown.map((d, i) => (
                <div
                  key={d.id}
                  className="nx-swap"
                  style={
                    {
                      animationDelay: `${Math.min(i * 30, 240)}ms`,
                    } as CSSProperties
                  }
                >
                  <DocCard
                    doc={d}
                    read={read}
                    project={projectName(d)}
                    now={now}
                    selected={selected.has(d.id)}
                    selecting={selecting}
                    drag={dragFor(d.id)}
                    onPick={(e) => pick(d.id, e)}
                    onPin={() => pin(d)}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </StScreen>
      {selecting ? (
        <div
          className="docs-bulk-bar"
          style={barX == null ? undefined : { left: barX }}
          role="toolbar"
          aria-label="Selected documents"
          data-docs-bulk=""
        >
          <span className="docs-bulk-count">{W.selected(picked.length)}</span>
          <span className="docs-bulk-sep" aria-hidden />
          <Button
            variant="text"
            icon={<LuStar size={14} aria-hidden />}
            disabled={!picked.length}
            onClick={() => bulkPin(picked)}
          >
            {allPinned ? W.unpin : W.pin}
          </Button>
          <DropMenu
            width={220}
            trigger={() => (
              <Button
                variant="text"
                icon={<LuFolder size={14} aria-hidden />}
                disabled={!picked.length}
              >
                {W.move}
              </Button>
            )}
          >
            <MenuRow icon={null} onClick={() => bulkMove(picked, null)}>
              {W.noProject}
            </MenuRow>
            {(projects.data ?? []).map((p) => (
              <MenuRow
                key={p.id}
                icon={null}
                onClick={() => bulkMove(picked, p.id, p.name)}
              >
                {p.name}
              </MenuRow>
            ))}
          </DropMenu>
          <Button
            variant="text"
            icon={<LuCopy size={14} aria-hidden />}
            disabled={!picked.length}
            onClick={() => bulkDuplicate(picked)}
          >
            {W.duplicate}
          </Button>
          <Button
            variant="text"
            danger
            icon={<LuTrash2 size={14} aria-hidden />}
            disabled={!picked.length}
            onClick={() => bulkTrash(picked)}
          >
            {W.trash}
          </Button>
          <span className="docs-bulk-sep" aria-hidden />
          <IconButton
            label={W.done}
            icon={<LuX size={14} aria-hidden />}
            onClick={clearSelection}
          />
        </div>
      ) : null}
      <RenameDocSheet
        doc={renaming}
        onSave={act.rename}
        onClose={() => setRenaming(null)}
      />
      {shareDoc ? (
        <ShareSheet
          doc={shareDoc}
          read={read}
          open={!!sharing}
          onClose={() => setSharing(null)}
        />
      ) : null}
    </div>
  );
}
