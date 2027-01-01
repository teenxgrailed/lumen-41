"use client";

import {
  type AnimationEvent,
  type ButtonHTMLAttributes,
  type MouseEvent,
  type ReactNode,
  forwardRef,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

import { createPortal } from "react-dom";
import {
  LuCheck,
  LuChevronDown,
  LuEllipsis,
  LuFileText,
  LuFolder,
  LuGraduationCap,
  LuPlus,
  LuRoute,
  LuTarget,
} from "react-icons/lu";

import { formatInTimeZone, newDate } from "@/lib/date-utils";
import { budgetNavItem, isBudgetPath } from "@/lib/needt3/budget";
import { clockOf } from "@/lib/needt3/focus";
import { useAgentHubNav } from "@/lib/needt3/hooks/agent-hub";
import { useBudgetNav } from "@/lib/needt3/hooks/budget";
import { useConnections } from "@/lib/needt3/hooks/connections";
import { useCreateDoc, useDocs, useUpdateDoc } from "@/lib/needt3/hooks/docs";
import { useEvents } from "@/lib/needt3/hooks/events";
import { useMail } from "@/lib/needt3/hooks/mail";
import {
  usePersonalPresetsVisible,
  useQuickPersonal,
} from "@/lib/needt3/hooks/personal";
import { usePlan } from "@/lib/needt3/hooks/plan";
import {
  useArchiveProject,
  useProjects,
  useUpdateProject,
} from "@/lib/needt3/hooks/projects";
import { useRoadmapNav } from "@/lib/needt3/hooks/roadmap";
import { useSettings, useTimeZone } from "@/lib/needt3/hooks/settings";
import { usePersonTasks } from "@/lib/needt3/hooks/tasks";
import { isLearnPath, learnNavItem } from "@/lib/needt3/learn";
import { newTasksMode } from "@/lib/needt3/new-tasks";
import { isPro } from "@/lib/needt3/paywall";
import { projectColor } from "@/lib/needt3/project-color";
import { notify } from "@/lib/notifications";

import { useNeedt3Ui } from "@/store/needt3-ui";

import { useV3PortalContainer } from "../ctx/PortalScope";
import { type CtxMenu, registerCtx } from "../ctx/registry";
import { DocThumb, useDocTokens } from "../docs/DocParts";
import { DocSwitch } from "../document/DocRail";
import { useOpenDocId } from "../document/open-doc";
import { useFocusRun } from "../focus/useFocusController";
import { RichMenu } from "../menu/RichMenu";
import { Tooltip } from "../menu/Tooltip";
import { ProBadge, PromoCard } from "../paywall";
import { personalMenuItems } from "../personal/menu-items";
import { folderStyleRows } from "../ui/folder-style-rows";
import { ProjectDeleteHost, askDeleteProject } from "../work/ProjectDeleteHost";
import { PROJECT_SWATCHES } from "../work/model";
import { AccountMenu } from "./AccountMenu";
import { ImportMenu } from "./ImportMenu";
import { PlaceGlyph } from "./PlaceGlyph";
import { useShellApi } from "./ShellContext";
import { agentsNavItem, isAgentsPath } from "./agents-nav";
import {
  dayProgress,
  leadBadge,
  nextEventBadge,
  overdueCount,
  unreadCount,
  urgentIssue,
} from "./live";
import {
  type PlaceId,
  type SectionId,
  type ShellPlace,
  TILE_SHORT,
  foldSection,
  moreAlign,
  moreIsWide,
  placeById,
  placeForPath,
  splitPlaces,
} from "./places";
import { useSidebarPrefs } from "./useSidebarPrefs";

/* ---------- live clock: re-render once a minute, on the minute ---------- */
function useMinute(timeZone: string) {
  const read = () =>
    formatInTimeZone(newDate(), timeZone, "yyyy-MM-dd'T'HH:mm");
  const [now, setNow] = useState(read);
  useEffect(() => {
    let t = 0;
    const tick = () => {
      setNow(read());
      t = window.setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    tick();
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeZone]);
  return now;
}

/* ---------- a place tile ---------- */
interface TileBadge {
  text: string;
  title?: string;
  danger?: boolean;
  accent?: boolean;
}

interface TileProps {
  place: { id: string; label: string };
  active: boolean;
  progress?: { done: number; total: number } | null;
  urgent?: string | null;
  badge?: TileBadge | null;
  alert?: string | null;
  wide?: boolean;
}

/** The urgent wash breathes three times, then rests (a new reason replays). */
function useRested(urgent: string | null | undefined) {
  const [rested, setRested] = useState(false);
  const issue = urgentIssue(urgent ?? null);
  useEffect(() => setRested(false), [issue]);
  const onAnimationEnd = (e: AnimationEvent<HTMLElement>) => {
    if (
      e.target === e.currentTarget &&
      String(e.animationName).includes("sb-urgent")
    )
      setRested(true);
  };
  return { rested, onAnimationEnd };
}

function tileClass({ wide, urgent }: TileProps, rested: boolean) {
  return (
    "sb-place sb-place-box" +
    (wide ? " is-wide" : "") +
    (urgent ? " sb-urgent is-urgent" + (rested ? " is-rested" : "") : "")
  );
}

function TileBody({
  place,
  active,
  progress,
  urgent,
  badge,
  alert,
}: TileProps) {
  const short = TILE_SHORT[place.id as PlaceId];
  const pct = progress
    ? Math.max(0, Math.min(1, progress.done / Math.max(progress.total, 1)))
    : 0;
  const full =
    !!progress && progress.total > 0 && progress.done >= progress.total;
  const label = progress ? (
    full ? (
      <>
        <LuCheck size={11} />
        {progress.done}/{progress.total}
      </>
    ) : (
      `${progress.done}/${progress.total}`
    )
  ) : null;
  return (
    <>
      <PlaceGlyph id={place.id} />
      <span className={`sb-place-label${active ? " is-on" : ""}`}>
        {short || place.label}
      </span>
      {progress ? (
        <span
          className={`sb-count${full ? " is-full" : ""}`}
          data-pct={Math.round(pct * 100)}
          title={`${progress.done} of ${progress.total} due today done`}
        >
          <span className="sb-count-label">{label}</span>
          <span
            className="sb-count-fill"
            aria-hidden="true"
            style={{
              clipPath: `inset(0 ${((1 - pct) * 100).toFixed(2)}% 0 0 round 9999px)`,
            }}
          >
            <span className="sb-count-label">{label}</span>
          </span>
        </span>
      ) : badge ? (
        <span
          className="sb-badge shell-place-tile-badge"
          title={badge.title}
          style={{
            background: urgent
              ? "color-mix(in oklch, var(--destructive) 18%, transparent)"
              : badge.danger
                ? "var(--destructive)"
                : badge.accent
                  ? "var(--fill-accent)"
                  : "var(--fill-5)",
            color: urgent
              ? "var(--destructive)"
              : badge.danger
                ? "var(--text-on-fill)"
                : badge.accent
                  ? "var(--accent)"
                  : "var(--text-secondary)",
          }}
        >
          {badge.text}
        </span>
      ) : null}
      {alert ? (
        <span
          className="shell-place-tile-layer"
          title={alert}
          style={{ right: badge ? 36 : 10 }}
        />
      ) : null}
    </>
  );
}

/** A place, not a link only: where you go AND what is waiting there. */
function PlaceTile(props: TileProps & { href: string }) {
  const { rested, onAnimationEnd } = useRested(props.urgent);
  const short = TILE_SHORT[props.place.id as PlaceId];
  return (
    <Link
      href={props.href}
      className={tileClass(props, rested)}
      aria-label={props.place.label}
      aria-current={props.active ? "page" : undefined}
      title={props.urgent || (short ? props.place.label : undefined)}
      data-sb-place={props.place.id}
      onAnimationEnd={props.urgent ? onAnimationEnd : undefined}
    >
      <TileBody {...props} />
    </Link>
  );
}

/** The More tile: a button (it opens the menu), drawn like a place. */
const MoreTile = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { active: boolean; wide: boolean }
>(function MoreTile({ active, wide, ...rest }, ref) {
  const place = { id: "more", label: "More" } as const;
  return (
    <button
      ref={ref}
      type="button"
      {...rest}
      className={tileClass({ place, active, wide }, false)}
      aria-label="More"
      aria-current={active ? "page" : undefined}
      data-sb-place="more"
    >
      <TileBody place={place} active={active} />
    </button>
  );
});

/* ---------- section heads, folds and rows ---------- */
function HeadBtn({
  label,
  onClick,
  on,
  btnRef,
  children,
}: {
  label: string;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  on?: boolean;
  btnRef?: React.Ref<HTMLButtonElement>;
  children: ReactNode;
}) {
  return (
    <Tooltip label={label} side="top-end">
      <button
        type="button"
        ref={btnRef}
        aria-label={label}
        aria-expanded={on || undefined}
        className={`sb-hbtn${on ? " is-on" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          onClick(e);
        }}
      >
        {children}
      </button>
    </Tooltip>
  );
}

function SectionHead({
  id,
  title,
  shut,
  addLabel,
  onAdd,
  addOpen,
  addRef,
  onFold,
}: {
  id: SectionId;
  title: string;
  shut: boolean;
  addLabel: string;
  onAdd: () => void;
  addOpen?: boolean;
  addRef?: React.Ref<HTMLButtonElement>;
  onFold: () => void;
}) {
  return (
    <div
      className={`sb-head${addOpen ? " is-hot" : ""}`}
      role="button"
      tabIndex={0}
      aria-expanded={!shut}
      data-sb-head={id}
      onClick={onFold}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onFold();
        }
      }}
    >
      <span className="sb-head-title">{title}</span>
      <span className="sb-head-tools">
        <HeadBtn label={addLabel} onClick={onAdd} on={addOpen} btnRef={addRef}>
          <LuPlus size={16} />
        </HeadBtn>
        <HeadBtn label={shut ? "Expand" : "Collapse"} onClick={onFold}>
          <span
            className="sb-chev"
            style={{ transform: shut ? "rotate(-90deg)" : "none" }}
          >
            <LuChevronDown size={15} />
          </span>
        </HeadBtn>
      </span>
    </div>
  );
}

function Fold({ shut, children }: { shut: boolean; children: ReactNode }) {
  return (
    <div
      className={`nx-fold${shut ? " is-shut" : ""}`}
      aria-hidden={shut || undefined}
      inert={shut || undefined}
    >
      <div className="base-stack">{children}</div>
    </div>
  );
}

/** A nav row: 32px, radius 10, 16px icon — the one sidebar rhythm. */
function SbRow({
  href,
  icon,
  label,
  current,
  trailing,
  hoverTrailing,
}: {
  href: string;
  icon: ReactNode;
  label: ReactNode;
  current?: boolean;
  trailing?: ReactNode;
  hoverTrailing?: ReactNode;
}) {
  return (
    <Link
      href={href}
      className={`sb-row${current ? " is-current" : ""}`}
      aria-current={current ? "page" : undefined}
    >
      <span className="sb-row-icon">{icon}</span>
      <span
        className="sb-row-label"
        title={
          typeof label === "string" && label.length > 22 ? label : undefined
        }
      >
        {label}
      </span>
      {trailing != null || hoverTrailing ? (
        <span className="sb-row-trail">
          {trailing != null ? (
            <span className="sb-row-count">{trailing}</span>
          ) : null}
          {hoverTrailing ? (
            <span className="sb-row-more">{hoverTrailing}</span>
          ) : null}
        </span>
      ) : null}
    </Link>
  );
}

/* ---------- Pin a doc: search first, arrows + Enter ---------- */
function PinPop({
  anchor,
  onClose,
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
}) {
  const container = useV3PortalContainer();
  const docs = useDocs();
  const update = useUpdateDoc();
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const list = (docs.data ?? []).filter(
    (d) =>
      !d.trashedAt &&
      !d.isFavorite &&
      (d.title || "Untitled").toLowerCase().includes(q.trim().toLowerCase())
  );
  useEffect(() => setI(0), [q]);
  useEffect(() => {
    const away = (e: globalThis.MouseEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !anchor?.contains(t)) onClose();
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [anchor, onClose]);
  useEffect(() => {
    panel.current
      ?.querySelector(`[data-i="${i}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [i]);
  const pin = (d: (typeof list)[number] | undefined) => {
    if (!d) return;
    onClose();
    void update
      .mutateAsync({ id: d.id, patch: { isFavorite: true } })
      .then(({ undo }) =>
        notify.success(`Pinned “${d.title || "Untitled"}”`, {
          action: { label: "Undo", onClick: () => void undo() },
        })
      )
      .catch(() => undefined);
  };
  if (!container) return null;
  const host = (anchor?.closest(".sb-head") as HTMLElement | null) ?? anchor;
  const r = host?.getBoundingClientRect();
  const left = Math.min((r?.right ?? 280) + 10, window.innerWidth - 300);
  const top = Math.max(
    8,
    Math.min((r?.top ?? 100) - 8, window.innerHeight - 380)
  );
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label="Pin a doc"
      className="nx-pop sb-pinpop"
      style={{ left, top }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          setI((n) => Math.min(n + 1, list.length - 1));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setI((n) => Math.max(n - 1, 0));
        } else if (e.key === "Enter") {
          e.preventDefault();
          pin(list[i]);
        }
      }}
    >
      <span className="sb-pinpop-grab" aria-hidden="true" />
      <input
        autoFocus
        className="sb-pinpop-q"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Pin a doc"
        aria-label="Pin a doc"
      />
      <div className="sb-pinpop-list scroll-inner" role="listbox">
        {list.length ? (
          list.map((d, n) => (
            <button
              key={d.id}
              type="button"
              role="option"
              aria-selected={n === i}
              data-i={n}
              className={`sb-pinpop-item${n === i ? " is-on" : ""}`}
              onMouseEnter={() => setI(n)}
              onClick={() => pin(d)}
            >
              <span className="sb-row-icon">
                <LuFileText size={16} />
              </span>
              <span className="sb-row-label" title={d.title || "Untitled"}>
                {d.title || "Untitled"}
              </span>
            </button>
          ))
        ) : (
          <span className="sb-pinpop-empty">
            {docs.isLoading
              ? "Loading…"
              : q
                ? "No docs match"
                : "Every doc is pinned"}
          </span>
        )}
      </div>
    </div>,
    container
  );
}

/* ---------- Focus: a pill that opens the Focus window ---------- */
const RING_R = 11;
const RING_C = 2 * Math.PI * RING_R;

/** While a session runs the pill shows its clock and a progress ring; the
 *  window (FocusHost) is the only place a session ends. */
function FocusControl() {
  const focusOpen = useNeedt3Ui((s) => s.focusOpen);
  const setFocusOpen = useNeedt3Ui((s) => s.setFocusOpen);
  const { run } = useFocusRun();
  const clock = run ? clockOf(run) : "";
  const state = run ? (run.paused ? "paused" : "live") : "idle";
  const label = run
    ? (run.paused ? "Focus paused · " : "Focus · ") +
      clock +
      (run.leftSec == null ? "" : " left") +
      " — open"
    : "Start a focus session";
  return (
    <Tooltip label={label} keys="⌘⇧F" side="top-start">
      <button
        type="button"
        aria-label={
          run
            ? `Focus session, ${clock}${run.leftSec == null ? "" : " left"}${run.paused ? ", paused" : ""} — open`
            : "Focus"
        }
        aria-haspopup="dialog"
        aria-expanded={focusOpen}
        data-sb-focus={state}
        className={`nx-press sb-focus sb-reveal${
          run ? ` is-live${run.paused ? " is-paused" : " focus-live"}` : ""
        }${focusOpen ? " is-open" : ""}`}
        onClick={() => setFocusOpen(true)}
      >
        <span className="sb-focus-mark" aria-hidden="true">
          {run ? (
            <svg
              width="20"
              height="20"
              viewBox="0 0 26 26"
              className="sb-focus-ring"
            >
              <circle
                cx="13"
                cy="13"
                r={RING_R}
                fill="none"
                stroke="var(--fill-5)"
                strokeWidth="2.4"
              />
              <circle
                className="shell-focus-control-circle"
                cx="13"
                cy="13"
                r={RING_R}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeDasharray={RING_C}
                strokeDashoffset={RING_C * (1 - run.pct)}
              />
            </svg>
          ) : null}
          <LuTarget size={run ? 10 : 16} />
        </span>
        <span className="sb-focus-label sb-reveal-label">
          {run ? clock : "Focus"}
        </span>
      </button>
    </Tooltip>
  );
}

/** "/projects?new=project" — the screen that owns the thing opens its own
 *  create flow (the prototype's `needt-new` event, as a URL). */
const newHref = (path: string, what: string) => `${path}?new=${what}`;

/* ---------- the rail ---------- */
export function Sidebar() {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const shell = useShellApi();
  const docOpen = useOpenDocId() !== null;
  const setComposerOpen = useNeedt3Ui((s) => s.setComposerOpen);
  const [prefs, setPrefs, , auto] = useSidebarPrefs();
  const { tiles, rest } = splitPlaces(prefs);
  const sections = prefs.sections.filter((s) => s.on);
  const timeZone = useTimeZone();
  const now = useMinute(timeZone);
  const today = now.slice(0, 10);

  const tasks = usePersonTasks();
  const docs = useDocs();
  const createDoc = useCreateDoc();
  const keepPersonal = useQuickPersonal();
  const presetsVisible = usePersonalPresetsVisible();
  const updateDoc = useUpdateDoc();
  const projects = useProjects();
  const updateProject = useUpdateProject();
  const archiveProject = useArchiveProject();
  const connections = useConnections();
  const agentsItem = agentsNavItem(useAgentHubNav());
  const budgetNav = useBudgetNav();
  const roadmapNav = useRoadmapNav();
  const plan = usePlan();
  const settings = useSettings();
  const budgetItem = budgetNavItem({
    enabled: budgetNav.enabled,
    pro: plan.data ? isPro(plan.data.kind) : undefined,
    prefs: settings.data?.prefs,
  });
  const learnItem = learnNavItem({
    pro: plan.data ? isPro(plan.data.kind) : undefined,
  });
  const showMail = tiles.some((p) => p.id === "mail");
  const showCal = tiles.some((p) => p.id === "calendar");
  const mail = useMail("inbox");
  const events = useEvents();

  const taskList = useMemo(() => tasks.data ?? [], [tasks.data]);
  const progress = dayProgress(taskList, today);
  const overdue = overdueCount(
    taskList,
    today,
    newTasksMode(settings.data?.prefs) === "day"
  );
  const unread = showMail ? unreadCount(mail.data ?? []) : 0;
  const cal = showCal ? nextEventBadge(events.data ?? [], now) : null;
  const down = (connections.data ?? []).filter((c) => c.state !== "connected");
  const mailDown = down.filter((c) => c.kind === "mail");

  const pinned = (docs.data ?? []).filter((d) => d.isFavorite && !d.trashedAt);
  const docRead = useDocTokens();
  const projectRows = (projects.data ?? [])
    .filter((p) => !p.archived)
    .slice()
    .sort((a, b) => a.position - b.position)
    .map((p) => ({
      ...p,
      open: taskList.filter((t) => t.projectId === p.id && !t.done && !t.noSlot)
        .length,
    }));

  const [pinOpen, setPinOpen] = useState(false);
  const pinRef = useRef<HTMLButtonElement>(null);
  const here = placeForPath(pathname);

  // One badge across the tiles: the most urgent (live.ts `leadBadge`).
  const lead = leadBadge({
    tiles: tiles.map((t) => t.id),
    eventMins: cal ? cal.mins : null,
    overdue,
    progress,
    unread,
  });
  const tile = (p: ShellPlace) => {
    const urgent =
      p.id === "today" && overdue
        ? `${overdue} overdue — they compete for today’s hours`
        : p.id === "calendar"
          ? (cal?.urgent ?? null)
          : null;
    const badge: TileBadge | null =
      p.id !== lead
        ? null
        : p.id === "tasks" && overdue
          ? {
              text: String(overdue),
              danger: true,
              title: `${overdue} overdue ${overdue === 1 ? "task" : "tasks"}`,
            }
          : p.id === "mail" && unread
            ? { text: String(unread), accent: true }
            : p.id === "calendar" && cal
              ? { text: cal.text }
              : null;
    const alert =
      p.id === "mail" && mailDown.length
        ? `${mailDown.map((c) => c.label).join(", ")} ${mailDown.length === 1 ? "needs" : "need"} reconnecting`
        : null;
    return (
      <PlaceTile
        place={p}
        href={p.href}
        active={here === p.id}
        progress={p.id === "today" && lead === "today" ? progress : null}
        urgent={urgent}
        badge={badge}
        alert={alert}
      />
    );
  };

  const fold = (id: SectionId) => void setPrefs((s) => foldSection(s, id));

  /* Right-click on what the rail owns (ctx.jsx: place, section, project, doc). */
  useEffect(() => {
    const offs = [
      registerCtx("place", ({ id }) => {
        const p = id ? placeById(id) : undefined;
        if (!p) return null;
        return [
          [{ label: "Open", run: () => router.push(p.href) }],
          [
            {
              label: auto.pinned.includes(p.id) ? "Unpin" : "Pin",
              run: () => void auto.togglePin(p.id),
            },
            { label: "Change in Settings…", run: shell.openCustomize },
          ],
        ];
      }),
      registerCtx("section", () => [
        [{ label: "Pinned places…", run: shell.openCustomize }],
      ]),
      registerCtx("project", ({ id }) => {
        const project = id
          ? (projects.data ?? []).find((x) => x.id === id)
          : undefined;
        if (!id) return null;
        const open = `/projects/${encodeURIComponent(id)}`;
        const groups: CtxMenu = [
          [
            { label: "Open", run: () => router.push(open) },
            { label: "Roadmap", run: () => router.push(`${open}/roadmap`) },
          ],
          [
            { label: "New Task", run: () => setComposerOpen(true) },
            {
              label: "New Doc",
              run: () => newDoc(id),
            },
          ],
        ];
        // Project names and colours belong to the project; a stale row (the
        // project is gone from the list) keeps only Open and the New rows.
        if (!project) return groups;
        groups.push(
          [
            // The project page opens its rename sheet from this flag.
            { label: "Rename", run: () => router.push(`${open}?rename=1`) },
            {
              label: "Color…",
              sub: PROJECT_SWATCHES.map(([name, value]) => ({
                label: name.charAt(0).toUpperCase() + name.slice(1),
                run: () => {
                  if (project.color === value) return;
                  void updateProject
                    .mutateAsync({ id, patch: { color: value } })
                    .then(({ undo }) =>
                      notify.success("Color changed", {
                        action: { label: "Undo", onClick: () => void undo() },
                      })
                    )
                    .catch(() => undefined);
                },
              })),
            },
          ],
          [
            {
              label: "Folder style…",
              sub: folderStyleRows(
                project.folderStyle ?? null,
                (folderStyle) => {
                  void updateProject
                    .mutateAsync({ id, patch: { folderStyle } })
                    .then(({ undo }) =>
                      notify.success("Folder style changed", {
                        action: { label: "Undo", onClick: () => void undo() },
                      })
                    )
                    .catch(() => undefined);
                }
              ),
            },
          ],
          [
            {
              label: "Archive",
              run: () => {
                void archiveProject
                  .archive(id)
                  .then(({ undo }) =>
                    notify.success(`Archived “${project.name}”`, {
                      action: { label: "Undo", onClick: () => void undo() },
                    })
                  )
                  .catch(() => undefined);
              },
            },
            {
              label: "Delete",
              tone: "danger",
              run: () => askDeleteProject(project),
            },
          ]
        );
        return groups;
      }),
      registerCtx("doc", ({ id }) => {
        const d = (docs.data ?? []).find((x) => x.id === id);
        if (!d) return null;
        return [
          [
            {
              label: "Open",
              run: () => router.push(`/pages/${encodeURIComponent(d.id)}`),
            },
          ],
          [
            {
              label: d.isFavorite ? "Unpin" : "Pin",
              run: () => {
                void updateDoc
                  .mutateAsync({
                    id: d.id,
                    patch: { isFavorite: !d.isFavorite },
                  })
                  .then(({ undo }) =>
                    notify.success(d.isFavorite ? "Unpinned" : "Pinned", {
                      action: { label: "Undo", onClick: () => void undo() },
                    })
                  )
                  .catch(() => undefined);
              },
            },
          ],
        ];
      }),
    ];
    return () => offs.forEach((off) => off());
  });

  function newDoc(projectId: string | null = null) {
    void createDoc
      .mutateAsync({ draft: { title: "", projectId } })
      .then(({ result }) => {
        if (result) router.push(`/pages/${encodeURIComponent(result.id)}`);
      })
      .catch(() => undefined);
  }

  const n = tiles.length;
  const moreActive = rest.some((p) => p.id === here);

  return (
    <aside className="shell-sidebar-stack" aria-label="Sidebar">
      <div className="shell-sidebar-row">
        <AccountMenu />
      </div>

      <div
        className="scroll-inner shell-sidebar-scroll-inner"
        onScroll={(e) => {
          if (e.currentTarget.scrollLeft) e.currentTarget.scrollLeft = 0;
        }}
      >
        <div className="shell-sidebar-grid">
          {tiles.map((p, i) => (
            <div
              key={p.id}
              className="sb-tile"
              style={{ animationDelay: `${i * 25}ms` }}
              data-ctx="place"
              data-ctx-id={p.id}
              data-ctx-child=""
            >
              {tile(p)}
            </div>
          ))}
          {/* More: every place that is not a tile, plus Customize. A full
              row of tiles puts More on a short full-width row of its own. */}
          <div
            className={`sb-tile${moreIsWide(n) ? " sb-tile-wide" : ""}`}
            style={{ animationDelay: `${n * 25}ms` }}
            data-ctx="section"
          >
            <RichMenu
              block
              align={moreAlign(n)}
              width={300}
              trigger={(open) => (
                <MoreTile active={open || moreActive} wide={moreIsWide(n)} />
              )}
              items={[
                ...(rest.length
                  ? rest.map((p) => ({
                      art: p.art,
                      title: p.label,
                      sub: p.sub,
                      onClick: () => router.push(p.href),
                    }))
                  : [
                      {
                        art: "page" as const,
                        title: "Everything is a tile",
                        sub: "Hide a place to keep it here",
                      },
                    ]),
                { sep: true as const },
                {
                  art: "tune" as const,
                  title: "Pinned places",
                  sub: "Arranged by what you open",
                  onClick: shell.openCustomize,
                },
              ]}
            />
          </div>
        </div>

        {/* Connections, Agents and Budget are one group: the column above
            spaces its children 16px apart, so three siblings would sit
            16px from each other. One wrapper keeps them at row step. */}
        <div className="base-stack" data-sb-system-group="">
          {/* Connections: one place for every account Needt reads; says
            "1 issue" in red while one is down. */}
          <div
            className="sb-tile shell-sidebar-sb-connections"
            data-sb-connections=""
          >
            <SbRow
              href="/connections"
              label="Connections"
              current={pathname.startsWith("/connections")}
              icon={<PlaceGlyph id="connections" />}
              trailing={
                down.length ? (
                  <span
                    className="shell-sidebar-sb-conn-issue"
                    data-sb-conn-issue=""
                    title={`${down.map((c) => c.label).join(", ")} ${down.length === 1 ? "needs" : "need"} reconnecting`}
                  >
                    <span className="shell-sidebar-bar" aria-hidden="true" />
                    {down.length} {down.length === 1 ? "issue" : "issues"}
                  </span>
                ) : null
              }
            />
          </div>

          {/* Agents: a place of its own, shown only while the agent hub is on
            for this person; the count is alerts they have not opened. */}
          {agentsItem ? (
            <div
              className="sb-tile shell-sidebar-sb-agents"
              data-sb-agents=""
              title={agentsItem.title}
            >
              <SbRow
                href={agentsItem.href}
                label={agentsItem.label}
                current={isAgentsPath(pathname)}
                icon={<PlaceGlyph id="agents" />}
                trailing={agentsItem.badge}
              />
            </div>
          ) : null}

          {/* Budget: a place of its own while the budget_module flag is on.
            Free sees it grey with a PRO pill and cannot hide it; Pro hides
            it in Settings -> General. */}
          {budgetItem ? (
            <div
              className={
                "sb-tile shell-sidebar-sb-budget" +
                (budgetItem.locked ? " is-locked" : "")
              }
              data-sb-budget={budgetItem.locked ? "locked" : ""}
            >
              <SbRow
                href={budgetItem.href}
                label={budgetItem.label}
                current={isBudgetPath(pathname)}
                icon={<PlaceGlyph id="budget" />}
                trailing={
                  budgetItem.locked ? <ProBadge size="sm" title="Pro" /> : null
                }
              />
            </div>
          ) : null}

          {/* Roadmap: a place of its own while the project_roadmap flag is on. */}
          {roadmapNav.enabled ? (
            <div
              className="sb-tile shell-sidebar-sb-roadmap"
              data-sb-roadmap=""
            >
              <SbRow
                href="/roadmap"
                label="Roadmap"
                current={pathname.startsWith("/roadmap")}
                icon={<LuRoute size={16} />}
              />
            </div>
          ) : null}

          {/* Learn: for everybody. Free sees it grey with a PRO pill (one
            lesson a day, no AI). */}
          {learnItem ? (
            <div
              className={
                "sb-tile shell-sidebar-sb-learn" +
                (learnItem.locked ? " is-locked" : "")
              }
              data-sb-learn={learnItem.locked ? "locked" : ""}
            >
              <SbRow
                href={learnItem.href}
                label={learnItem.label}
                current={isLearnPath(pathname)}
                icon={<LuGraduationCap size={16} />}
                trailing={
                  learnItem.locked ? <ProBadge size="sm" title="Pro" /> : null
                }
              />
            </div>
          ) : null}
        </div>

        {sections.map((sec) =>
          sec.id === "starred" ? (
            <div
              key="starred"
              className="sb-tile base-stack"
              data-ctx="section"
            >
              <SectionHead
                id="starred"
                title="Pinned"
                shut={!!prefs.collapsed.starred}
                addLabel="Pin a doc"
                addOpen={pinOpen}
                addRef={pinRef}
                onAdd={() => setPinOpen((v) => !v)}
                onFold={() => fold("starred")}
              />
              <Fold shut={!!prefs.collapsed.starred}>
                {pinned.length ? (
                  pinned.map((d) => (
                    <div
                      key={d.id}
                      className="nx-swap"
                      data-ctx="doc"
                      data-ctx-id={d.id}
                      data-ctx-child=""
                    >
                      <SbRow
                        href={`/pages/${encodeURIComponent(d.id)}`}
                        label={d.title || "Untitled"}
                        current={pathname === `/pages/${d.id}`}
                        icon={
                          /* A pinned row wears the page's own face (ground +
                             first lines), like the prototype's PinnedFace. */
                          <span className="shell-pinned-face-grid">
                            <DocThumb doc={d} read={docRead} w={14} h={18} />
                          </span>
                        }
                      />
                    </div>
                  ))
                ) : (
                  <span className="nx-swap base-meta shell-sidebar-swap">
                    Pin docs to keep them close
                  </span>
                )}
              </Fold>
              {pinOpen ? (
                <PinPop
                  anchor={pinRef.current}
                  onClose={() => setPinOpen(false)}
                />
              ) : null}
            </div>
          ) : (
            <div
              key="projects"
              className="sb-tile base-stack"
              data-ctx="section"
            >
              <SectionHead
                id="projects"
                title="Projects"
                shut={!!prefs.collapsed.projects}
                addLabel="New project"
                onAdd={() => router.push(newHref("/projects", "project"))}
                onFold={() => fold("projects")}
              />
              <Fold shut={!!prefs.collapsed.projects}>
                {/* A task dragged onto a project row moves into it (the drag
                    layer reads data-drop="project"). */}
                {projectRows.map((p) => (
                  <div
                    key={p.id}
                    data-ctx="project"
                    data-ctx-id={p.id}
                    data-ctx-child=""
                    data-drop="project"
                    data-id={p.id}
                    data-label={p.name}
                  >
                    <SbRow
                      href={`/projects/${encodeURIComponent(p.id)}`}
                      label={p.name}
                      current={pathname === `/projects/${p.id}`}
                      icon={
                        <span
                          className="shell-sidebar-grid-2"
                          style={{ color: projectColor(p.id, p.color) }}
                        >
                          <LuFolder size={16} />
                        </span>
                      }
                      trailing={p.open ? p.open : null}
                      hoverTrailing={
                        <button
                          type="button"
                          className="sb-hbtn sb-hbtn-sm"
                          aria-label={`Actions for ${p.name}`}
                          onClick={(e) => {
                            // "…" opens the same menu a right-click does.
                            e.preventDefault();
                            e.stopPropagation();
                            const r = e.currentTarget.getBoundingClientRect();
                            e.currentTarget.dispatchEvent(
                              new globalThis.MouseEvent("contextmenu", {
                                bubbles: true,
                                cancelable: true,
                                clientX: r.left,
                                clientY: r.bottom + 4,
                              })
                            );
                          }}
                        >
                          <LuEllipsis size={15} />
                        </button>
                      }
                    />
                  </div>
                ))}
              </Fold>
            </div>
          )
        )}
      </div>

      <div className="shell-sidebar-stack-2">
        <PromoCard />
        <div className="sb-foot shell-sidebar-foot">
          <span
            data-drop="focus"
            className="pop-up focus-icon shell-sidebar-drop"
          >
            <FocusControl />
          </span>
          <ImportMenu />
          <span className="shell-sidebar-row-2">
            {/* The one create button for everything. A page's own + only
                makes that page's thing. */}
            <RichMenu
              up
              align="right"
              width={300}
              trigger={(open) => (
                <button
                  type="button"
                  aria-label="Create"
                  aria-expanded={open}
                  className="nx-btn nx-btn-secondary sb-create"
                >
                  <LuPlus size={16} />
                  Create
                </button>
              )}
              items={[
                {
                  art: "task",
                  title: "New task",
                  sub: "Placed into a free hour",
                  kbd: "N",
                  onClick: () => setComposerOpen(true),
                },
                {
                  art: "doc",
                  title: "New doc",
                  sub: "A page for anything",
                  onClick: () => newDoc(),
                },
                {
                  art: "event",
                  title: "New event",
                  sub: "Blocks time on your calendar",
                  onClick: () => router.push(newHref("/calendar", "event")),
                },
                {
                  art: "work",
                  title: "New project",
                  sub: "A folder with its own colour",
                  onClick: () => router.push(newHref("/projects", "project")),
                },
                {
                  art: "habit",
                  title: "New habit",
                  sub: "Comes back daily, never piles up",
                  onClick: () => router.push(newHref("/habits", "habit")),
                },
                {
                  art: "stack",
                  title: "New moodboard",
                  sub: "References side by side",
                  onClick: () =>
                    router.push(newHref("/moodboards", "moodboard")),
                },
                ...personalMenuItems(
                  (preset) => void keepPersonal(preset),
                  presetsVisible
                ),
              ]}
            />
          </span>
        </div>
        {/* A document is open but the rail shows places: the switcher stays at
            the bottom-left, so the document's panel is one click away. */}
        {docOpen ? <DocSwitch value="app" /> : null}
        <ProjectDeleteHost />
      </div>
    </aside>
  );
}
