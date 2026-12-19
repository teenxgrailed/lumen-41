/**
 * Where Needt opens. Pure, shared by the client tracker, `/api/user-settings`
 * and the entry route (`src/app/page.tsx`).
 *
 * Two keys in `UserSettings.prefs`, so both are readable and writable through
 * `/api/user-settings`:
 *
 *   startScreen  "last" | "home" | "tasks" | "calendar"   (default "last")
 *   lastScreen   { path, at }  the last app screen and when it was left
 *                (`at` is ms since epoch, stamped by the server on write)
 *
 * The entry decision only applies where the person did not name a URL: the
 * bare address, the installed app's start URL and the post-sign-in default. A
 * deep link, a notification link or a typed URL is an explicit path and always
 * wins (`explicitPath`).
 */

export type StartScreen = "last" | "home" | "tasks" | "calendar";

export const START_SCREENS: readonly StartScreen[] = [
  "last",
  "home",
  "tasks",
  "calendar",
];
export const START_SCREEN_PREF = "startScreen";
export const LAST_SCREEN_PREF = "lastScreen";
export const DEFAULT_START_SCREEN: StartScreen = "last";

/** The options of the "Open Needt on" row. */
export const START_SCREEN_OPTIONS = [
  ["last", "Last screen"],
  ["home", "Home"],
  ["tasks", "Tasks"],
  ["calendar", "Calendar"],
] as const;

/** A last screen older than this is stale: the person gets their start screen. */
export const LAST_SCREEN_MAX_AGE_MS = 8 * 60 * 60 * 1000;
/** A clock a little ahead of the server's still counts as fresh. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export const HOME_PATH = "/today";

const START_PATHS: Record<Exclude<StartScreen, "last">, string> = {
  home: HOME_PATH,
  tasks: "/tasks",
  calendar: "/calendar",
};

/**
 * Screens worth coming back to. Anything else (settings, auth, onboarding,
 * upgrade, setup, admin, trash, templates, one-off flows) is never remembered.
 */
const REMEMBERED_PREFIXES: readonly string[] = [
  "/today",
  "/tasks",
  "/calendar",
  "/pages",
  "/projects",
  "/mail",
  "/boards",
  "/goals",
  "/habits",
  "/moodboards",
  "/budget",
  "/agents",
  "/shared",
];

/** Query parameters that start a one-off flow, not a place: dropped. */
const TRANSIENT_PARAMS: readonly string[] = [
  "launch",
  "new",
  "checkout",
  "session_id",
  "step",
  "error",
  "connected",
  "code",
  "state",
  "token",
  "callbackUrl",
];

const MAX_PATH_LENGTH = 300;

export interface LastScreen {
  path: string;
  /** Milliseconds since the epoch. */
  at: number;
}

export const isStartScreen = (v: unknown): v is StartScreen =>
  typeof v === "string" && (START_SCREENS as readonly string[]).includes(v);

/**
 * The remembered form of a location (`/pages/abc?tab=x`), or null when the
 * screen is not one to come back to. Always a local path: it ends up in a
 * redirect.
 */
export function rememberablePath(
  pathname: string | null | undefined,
  search: string | null | undefined = ""
): string | null {
  if (!pathname || !pathname.startsWith("/") || pathname.startsWith("//"))
    return null;
  if (pathname.includes("\\") || pathname.includes("?")) return null;
  const known = REMEMBERED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
  if (!known) return null;
  const params = new URLSearchParams(search ?? "");
  for (const key of TRANSIENT_PARAMS) params.delete(key);
  const query = params.toString();
  const path = query ? `${pathname}?${query}` : pathname;
  if (path.length > MAX_PATH_LENGTH) return null;
  // Whatever a stored or sent string says, it must survive the same check.
  try {
    const url = new URL(path, "https://needt.invalid");
    if (url.origin !== "https://needt.invalid") return null;
  } catch {
    return null;
  }
  return path;
}

/** A path as stored (`/tasks?view=week`) checked as a whole string. */
export function rememberableLocation(
  value: string | null | undefined
): string | null {
  if (typeof value !== "string") return null;
  const cut = value.indexOf("?");
  return cut === -1
    ? rememberablePath(value)
    : rememberablePath(value.slice(0, cut), value.slice(cut + 1));
}

/** The stored last screen, or null when it is absent or not usable. */
export function normalizeLastScreen(value: unknown): LastScreen | null {
  if (!value || typeof value !== "object") return null;
  const { path, at } = value as Record<string, unknown>;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  const clean = rememberableLocation(typeof path === "string" ? path : null);
  return clean ? { path: clean, at } : null;
}

/** The saved "Open Needt on" choice, or the default when absent or unknown. */
export function startScreenFrom(prefs: unknown): StartScreen {
  const raw =
    prefs && typeof prefs === "object"
      ? (prefs as Record<string, unknown>)[START_SCREEN_PREF]
      : null;
  return isStartScreen(raw) ? raw : DEFAULT_START_SCREEN;
}

export function lastScreenFrom(prefs: unknown): LastScreen | null {
  return prefs && typeof prefs === "object"
    ? normalizeLastScreen((prefs as Record<string, unknown>)[LAST_SCREEN_PREF])
    : null;
}

export function isFresh(last: LastScreen, nowMs: number): boolean {
  const age = nowMs - last.at;
  return age >= -CLOCK_SKEW_MS && age < LAST_SCREEN_MAX_AGE_MS;
}

export type StartReason = "explicit" | "last" | "start-screen" | "home";

export interface StartDecision {
  path: string;
  reason: StartReason;
}

/**
 * The one decision. `explicitPath` is a URL the person (or a link) named:
 * it wins over everything and is never redirected away from. Otherwise the
 * "Open Needt on" choice decides; "last" falls back to Home when nothing is
 * saved or what is saved is 8 hours old or more.
 */
export function decideStartScreen(input: {
  choice: StartScreen;
  last: LastScreen | null;
  nowMs: number;
  explicitPath?: string | null;
}): StartDecision {
  const explicit = input.explicitPath;
  if (explicit && explicit !== "/")
    return { path: explicit, reason: "explicit" };
  if (input.choice !== "last")
    return { path: START_PATHS[input.choice], reason: "start-screen" };
  if (input.last && isFresh(input.last, input.nowMs))
    return { path: input.last.path, reason: "last" };
  return { path: HOME_PATH, reason: "home" };
}
