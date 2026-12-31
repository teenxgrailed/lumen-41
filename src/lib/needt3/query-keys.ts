/**
 * TanStack Query keys for design v3 (docs/port/02-task-plan.md §2.3).
 *
 * Every key starts with "v3", so the new screens never share a cache entry
 * with the old ones (`["tasks"]` in src/hooks/useTaskMutations.ts and
 * friends). A list key is a prefix of its filtered variants, so
 * `invalidateQueries({ queryKey: qk.tasks() })` refreshes every filter.
 */

export interface TaskFilter {
  projectId?: string;
  /** "live" (default) hides Trash; "trash" shows only Trash. */
  scope?: "live" | "trash" | "all";
}

export interface DateRange {
  /** "YYYY-MM-DD", inclusive. */
  from: string;
  /** "YYYY-MM-DD", exclusive. */
  to: string;
}

export type DocsSort = "updated" | "viewed" | "created" | "title";
export type MailFolder = "inbox" | "archive" | "trash" | "all";

const V3 = "v3" as const;

export const qk = {
  all: () => [V3] as const,

  tasks: (filter?: TaskFilter) =>
    filter ? ([V3, "tasks", filter] as const) : ([V3, "tasks"] as const),
  task: (id: string) => [V3, "task", id] as const,

  /** The person's labels (`GET /api/tags`). */
  labels: () => [V3, "labels"] as const,
  /** The person's work schedules (`GET /api/work-schedules`), for a task's Hours. */
  workSchedules: () => [V3, "work-schedules"] as const,

  projects: () => [V3, "projects"] as const,
  imports: () => [V3, "imports"] as const,
  /** What Needt has learned about the person (`GET /api/ai/memories`). */
  memories: () => [V3, "memories"] as const,
  /** Whether first-run examples are still on the account (`GET /api/onboarding/sample`). */
  sample: () => [V3, "sample"] as const,
  /** The first-replan demo on Today (`GET /api/onboarding/first-replan`). */
  firstReplan: () => [V3, "first-replan"] as const,
  project: (id: string) => [V3, "project", id] as const,
  /** The project's brief for an outside AI (`GET /api/projects/[id]/ai-prompt`). */
  projectAiPrompt: (id: string) => [V3, "project-ai-prompt", id] as const,

  events: (range?: DateRange) =>
    range ? ([V3, "events", range] as const) : ([V3, "events"] as const),

  /** Personal time blocks (`GET /api/personal-blocks`). */
  personal: () => [V3, "personal"] as const,
  /** Whether the personal time presets are shown (`GET /api/personal-blocks/presets`). */
  personalPresets: () => [V3, "personal-presets"] as const,

  docs: (sort?: DocsSort) =>
    sort ? ([V3, "docs", sort] as const) : ([V3, "docs"] as const),
  doc: (id: string) => [V3, "doc", id] as const,
  /** Today's idea cards (`GET /api/ideas/cards`), optionally for one local day. */
  ideaCards: (day?: string) =>
    day ? ([V3, "idea-cards", day] as const) : ([V3, "idea-cards"] as const),
  /** The person's ideas (`GET /api/ideas`), optionally one state. */
  ideas: (state?: string) =>
    state ? ([V3, "ideas", state] as const) : ([V3, "ideas"] as const),
  /** The day plan of a date (`GET /api/day-plan?date=`). */
  dayPlan: (date?: string) =>
    date ? ([V3, "day-plan", date] as const) : ([V3, "day-plan"] as const),
  /** The Someday list (`GET /api/someday`). */
  someday: () => [V3, "someday"] as const,
  /** Whether the day's note exists (`useDailyNote`). */
  dailyNote: (day: string) => [V3, "daily-note", day] as const,
  /** The day's highlight (`GET /api/highlight?date=`). */
  /** Home stats (`GET /api/stats?range=`). */
  stats: (range: "week" | "month") => [V3, "stats", range] as const,
  /** Home day streak (`GET /api/streak`). */
  streak: () => [V3, "streak"] as const,
  /** The day's morning brief (`GET /api/ai/morning-brief?date=`). */
  morningBrief: (day: string) => [V3, "morning-brief", day] as const,
  /** The Starter game's entry-card state (`GET /api/starter-game`). */
  starterGame: () => [V3, "starter-game"] as const,
  /** Today's weather for the saved City (`GET /api/weather`). */
  weather: () => [V3, "weather"] as const,
  /** Whether the Sunday review page of this title exists. */
  weeklyReview: (title: string) => [V3, "weekly-review", title] as const,
  highlight: (day: string) => [V3, "highlight", day] as const,
  /** The week's focuses from the Sunday review (`GET /api/week-focus?weekStart=`). */
  weekFocus: (weekStart: string) => [V3, "week-focus", weekStart] as const,
  /** The agent's highlight suggestions for a day (`POST /api/ai/highlight-suggestions`). */
  highlightSuggestions: (day: string) =>
    [V3, "highlight-suggestions", day] as const,
  /** The "From yesterday" note in a day's daily note. */
  yesterdayNote: (day: string) => [V3, "yesterday-note", day] as const,
  templates: () => [V3, "templates"] as const,
  shared: () => [V3, "shared"] as const,
  trash: () => [V3, "trash"] as const,
  /** Pages in Trash (`GET /api/pages?trashed=true`); under `trash`, so a trash or restore refreshes it. */
  trashedDocs: () => [V3, "trash", "docs"] as const,
  /** The files attached to one page (`GET /api/pages/:id/assets`). */
  pageAssets: (id: string) => [V3, "doc", id, "assets"] as const,

  habits: () => [V3, "habits"] as const,
  /** Whether Quit habits show here: "on", "upgrade" or "off" (from GET /api/habits). */
  quitGate: () => [V3, "habits", "quit-gate"] as const,
  quitSummary: (id: string) => [V3, "habits", "quit", id, "summary"] as const,
  habitEvents: (id: string) => [V3, "habits", "quit", id, "events"] as const,
  checkins: (range?: DateRange) =>
    range ? ([V3, "checkins", range] as const) : ([V3, "checkins"] as const),
  /** The long read for "Last four months"; under `checkins`, so a tick refreshes it too. */
  checkinHistory: () => [V3, "checkins", "history"] as const,

  mail: (folder?: MailFolder) =>
    folder ? ([V3, "mail", folder] as const) : ([V3, "mail"] as const),
  thread: (id: string) => [V3, "thread", id] as const,

  boards: () => [V3, "boards"] as const,
  board: (id: string) => [V3, "board", id] as const,

  /** The one running Focus session (`GET /api/focus/session`), or none. */
  focusSession: () => [V3, "focus", "session"] as const,
  /** Today's minutes and the streak (`GET /api/focus`). */
  focusStats: () => [V3, "focus", "stats"] as const,

  connections: () => [V3, "connections"] as const,
  onboardingCalendars: () => [V3, "onboarding", "calendars"] as const,
  /** Whether the Agents item shows, and its unread count (`GET /api/agent-hub/badge`). */
  agentHubNav: () => [V3, "agent-hub-nav"] as const,
  budgetNav: () => [V3, "budget-nav"] as const,
  /** Whether focus blocking shows (`GET /api/blocking/access`). */
  blockingAccess: () => [V3, "blocking-access"] as const,
  /** Blocking profiles (`GET /api/blocking/profiles`). */
  blockingProfiles: () => [V3, "blocking-profiles"] as const,
  /** Whether the Roadmap item shows (`GET /api/roadmap/nav`). */
  roadmapNav: () => [V3, "roadmap-nav"] as const,
  /** One roadmap's stages (`GET /api/roadmap`). */
  roadmap: (source: string, projectId?: string | null) =>
    [V3, "roadmap", source, projectId ?? null] as const,
  /** Whether the 20:00 habit push exists for this account (`GET /api/habits/evening-push`). */
  habitEveningPush: () => [V3, "habit-evening-push"] as const,
  /** Topics, lessons and today's count (`GET /api/learn`). */
  learn: () => [V3, "learn"] as const,
  learnTopic: (id: string) => [V3, "learn", "topic", id] as const,
  settings: () => [V3, "settings"] as const,
  /** The chronotype choice and its gate (`GET /api/energy/profile`). */
  energyCurve: () => [V3, "energy-curve"] as const,
  /** The phone app menu of this account (`GET /api/phone-menu`). */
  phoneMenu: () => [V3, "phone-menu"] as const,
  /** The changelog feed and what is unseen (`GET /api/whats-new`). */
  whatsNew: () => [V3, "whats-new"] as const,
  plan: () => [V3, "plan"] as const,
  /** Creem's free days on Pro (`GET /api/billing/checkout`). */
  proTrial: () => [V3, "pro-trial"] as const,
  aiAvailability: () => [V3, "ai-availability"] as const,
  nudges: () => [V3, "nudges"] as const,
  /** The bell's feed; under `nudges` so marking a nudge read refreshes it too. */
  notifications: (group: string) => [V3, "nudges", "feed", group] as const,
  shell: () => [V3, "shell"] as const,
  search: (q: string) => [V3, "search", q] as const,
  /** Every cached search, whatever the query. */
  searches: () => [V3, "search"] as const,
} as const;

export type QueryKeyOf<K extends keyof typeof qk> = ReturnType<(typeof qk)[K]>;
