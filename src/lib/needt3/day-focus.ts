/**
 * DAY FOCUS - shared, client-safe types and pure helpers (openspec
 * add-day-focus-project). The server (`src/services/day-focus`), the REST
 * routes, the MCP tools and the Home widget all speak these shapes, so the
 * contract lives once, here. No Prisma, no clock, no I/O.
 */

/** A person sets `planned` and `worked`; an agent only `proposed`. */
export type FocusKind = "planned" | "worked";

/** At most this many projects per date and kind. */
export const DAY_FOCUS_MAX_PROJECTS = 3;
/** A read covers at most this many days. */
export const DAY_FOCUS_MAX_RANGE_DAYS = 62;
/** At most this many open proposals per date and per person. */
export const PROPOSALS_PER_DATE = 3;
export const PROPOSALS_PER_PERSON = 14;
/** A dismissed proposal is remembered this long. */
export const DISMISS_MEMORY_DAYS = 7;
export const PROPOSAL_NOTE_MAX = 200;

/** A project as the focus surface shows it. */
export interface FocusProject {
  id: string;
  name: string;
  color: string | null;
  icon: string | null;
  /** `/api/projects/<id>/cover?v=<n>` or null. */
  coverUrl: string | null;
}

export type PlannedSource = "manual" | "rotation";

export interface FocusPlanned {
  project: FocusProject;
  source: PlannedSource;
}

export interface FocusProposal {
  id: string;
  project: FocusProject;
  note: string | null;
  /** Who proposed it ("claude", a hub agent name, ...). */
  by: string | null;
}

export interface FocusDay {
  /** Local date, YYYY-MM-DD. */
  date: string;
  /** Effective planned focus: stored rows, else the weekday's rotation. */
  planned: FocusPlanned[];
  /** What the person says they worked on. Never derived from the rotation. */
  worked: FocusProject[];
  /** Open proposals from agents (never read by the scheduler). */
  proposed: FocusProposal[];
  /** Only with `include=counts`. */
  counts?: { events: number; tasks: number };
}

/** weekday 1 = Monday ... 7 = Sunday to ordered projects. */
export type FocusRotation = Record<string, FocusProject[]>;

export interface DayFocusResponse {
  from: string;
  to: string;
  days: FocusDay[];
  rotation: FocusRotation;
}

/** PUT /api/day-focus */
export interface DayFocusSetBody {
  date: string;
  kind: FocusKind;
  projectIds: string[];
}

/** PUT /api/day-focus/rotation: weekdays "1".."7" to ordered project ids. */
export interface RotationBody {
  rules: Record<string, string[]>;
}

/** POST /api/day-focus/proposals */
export interface ProposalBody {
  date: string;
  projectId: string;
  note?: string;
}

export const DAY_FOCUS_KEY = "day-focus";

/** TanStack Query keys of the surface. */
export const dayFocusKeys = {
  all: [DAY_FOCUS_KEY] as const,
  range: (from: string, to: string, counts: boolean) =>
    [DAY_FOCUS_KEY, "range", from, to, counts] as const,
};

/** ISO weekday of a YYYY-MM-DD key: 1 = Monday ... 7 = Sunday (no time zone). */
export function isoWeekday(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow === 0 ? 7 : dow;
}
