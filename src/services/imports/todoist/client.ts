import { newDate } from "@/lib/date-utils";

import {
  TODOIST_RESOURCE_TYPES,
  type TodoistSnapshot,
  todoistSnapshotSchema,
} from "./types";

/**
 * Todoist over plain fetch (no SDK): the OAuth code exchange and one full
 * sync. Every failure becomes a TodoistApiError whose `code` the run stores
 * as a warning, so the person sees why the import stopped.
 *
 * Checked against https://developer.todoist.com/api/v1/ on 2026-12-24. Apps
 * created now get a one-hour access token and a refresh token; the import
 * reads everything right after the person connects and keeps neither, so
 * there is nothing to refresh.
 */

export const TODOIST_AUTHORIZE_URL = "https://app.todoist.com/oauth/authorize";
export const TODOIST_TOKEN_URL = "https://api.todoist.com/oauth/access_token";
export const TODOIST_SYNC_URL = "https://api.todoist.com/api/v1/sync";
export const TODOIST_SCOPE = "data:read";

const REQUEST_TIMEOUT_MS = 60_000;
/** Retries of a sync after a 429, a 5xx or a dropped connection. */
const SYNC_RETRIES = 3;
/** A longer Retry-After fails the run and tells the person when to return. */
const MAX_RETRY_WAIT_SECONDS = 60;
/** Older full-sync data than this is topped up with one incremental sync. */
const STALE_FULL_SYNC_MS = 5 * 60_000;

export type Sleep = (ms: number) => Promise<void>;

const defaultSleep: Sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

export type TodoistErrorCode =
  | "unauthorized"
  | "rate_limited"
  | "unavailable"
  | "bad_response";

export class TodoistApiError extends Error {
  constructor(
    public readonly code: TodoistErrorCode,
    message: string,
    public readonly status?: number,
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "TodoistApiError";
  }
}

export interface TodoistOAuthConfig {
  clientId: string;
  clientSecret: string;
}

/** Null when TODOIST_CLIENT_ID / TODOIST_CLIENT_SECRET are not set. */
export function getTodoistOAuthConfig(): TodoistOAuthConfig | null {
  const clientId = process.env.TODOIST_CLIENT_ID?.trim();
  const clientSecret = process.env.TODOIST_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function buildTodoistAuthorizeUrl(
  config: TodoistOAuthConfig,
  state: string
): string {
  const url = new URL(TODOIST_AUTHORIZE_URL);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("scope", TODOIST_SCOPE);
  url.searchParams.set("state", state);
  return url.toString();
}

function errorForStatus(status: number, retryAfter?: number): TodoistApiError {
  if (status === 401 || status === 403) {
    return new TodoistApiError(
      "unauthorized",
      "Todoist did not accept the access. Connect again and retry.",
      status
    );
  }
  if (status === 429) {
    const minutes = retryAfter ? Math.max(1, Math.ceil(retryAfter / 60)) : 15;
    return new TodoistApiError(
      "rate_limited",
      `Todoist is limiting requests right now. Try again in ${minutes} ${
        minutes === 1 ? "minute" : "minutes"
      }.`,
      status,
      retryAfter
    );
  }
  if (status >= 500) {
    return new TodoistApiError(
      "unavailable",
      "Todoist is not responding. Try again later.",
      status,
      retryAfter
    );
  }
  return new TodoistApiError(
    "bad_response",
    `Todoist answered with an unexpected status (${status}).`,
    status
  );
}

/** `Retry-After` (seconds), or the `error_extra.retry_after` Todoist sends. */
async function readRetryAfter(response: Response): Promise<number | undefined> {
  const header = Number(response.headers.get("retry-after") ?? "");
  if (Number.isFinite(header) && header > 0) return header;
  try {
    const body = (await response.json()) as {
      error_extra?: { retry_after?: unknown };
    };
    const seconds = Number(body?.error_extra?.retry_after);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
  } catch {
    return undefined;
  }
}

async function post(
  url: string,
  body: URLSearchParams,
  token: string | null,
  fetchImpl: typeof fetch
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new TodoistApiError(
      "unavailable",
      "Could not reach Todoist. Try again later."
    );
  }
  if (!response.ok) {
    throw errorForStatus(response.status, await readRetryAfter(response));
  }
  try {
    return await response.json();
  } catch {
    throw new TodoistApiError(
      "bad_response",
      "Todoist sent a response that is not JSON."
    );
  }
}

/** `post` for reads, which are safe to repeat. */
async function postWithRetry(
  url: string,
  body: URLSearchParams,
  token: string,
  fetchImpl: typeof fetch,
  sleep: Sleep
): Promise<unknown> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await post(url, body, token, fetchImpl);
    } catch (error) {
      const retryable =
        error instanceof TodoistApiError &&
        (error.code === "rate_limited" || error.code === "unavailable");
      if (!retryable || attempt >= SYNC_RETRIES) throw error;
      const seconds = error.retryAfterSeconds ?? 2 ** (attempt + 1);
      if (seconds > MAX_RETRY_WAIT_SECONDS) throw error;
      await sleep(seconds * 1_000);
    }
  }
}

export async function exchangeTodoistCode(
  config: TodoistOAuthConfig,
  code: string,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const json = (await post(
    TODOIST_TOKEN_URL,
    new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
    }),
    null,
    fetchImpl
  )) as { access_token?: unknown };
  if (typeof json?.access_token !== "string" || !json.access_token) {
    throw new TodoistApiError(
      "bad_response",
      "Todoist did not return an access token."
    );
  }
  return json.access_token;
}

async function sync(
  token: string,
  syncToken: string,
  fetchImpl: typeof fetch,
  sleep: Sleep
): Promise<TodoistSnapshot> {
  const json = await postWithRetry(
    TODOIST_SYNC_URL,
    new URLSearchParams({
      sync_token: syncToken,
      resource_types: JSON.stringify(TODOIST_RESOURCE_TYPES),
    }),
    token,
    fetchImpl,
    sleep
  );
  const parsed = todoistSnapshotSchema.safeParse(json);
  if (!parsed.success) {
    throw new TodoistApiError(
      "bad_response",
      "Todoist sent data in a shape Needt does not recognise."
    );
  }
  return parsed.data;
}

/** Changed objects replace the old ones by id; new ones are added. */
function mergeById<T extends { id: string }>(base: T[], changes: T[]): T[] {
  const byId = new Map(base.map((object) => [object.id, object]));
  for (const object of changes) byId.set(object.id, object);
  return [...byId.values()];
}

/**
 * Everything the importer reads: one full sync, plus one incremental sync
 * when Todoist says the full one was generated a while ago (big accounts).
 */
export async function fetchTodoistSnapshot(
  token: string,
  fetchImpl: typeof fetch = fetch,
  sleep: Sleep = defaultSleep
): Promise<TodoistSnapshot> {
  const full = await sync(token, "*", fetchImpl, sleep);
  const generatedAt = Date.parse(full.full_sync_date_utc ?? "");
  const stale = newDate().getTime() - generatedAt > STALE_FULL_SYNC_MS;
  if (!full.sync_token || !stale) return full;

  const changes = await sync(token, full.sync_token, fetchImpl, sleep);
  return {
    ...full,
    projects: mergeById(full.projects, changes.projects),
    sections: mergeById(full.sections, changes.sections),
    items: mergeById(full.items, changes.items),
    labels: mergeById(full.labels, changes.labels),
    notes: mergeById(full.notes, changes.notes),
    project_notes: mergeById(full.project_notes, changes.project_notes),
    reminders: mergeById(full.reminders, changes.reminders),
  };
}
