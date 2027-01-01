import { pageCollaborationDraftKey } from "@/services/pages/page-collaboration-protocol";

export const OFFLINE_SCHEMA_VERSION = 2;

export interface NeedtOfflineScope {
  userId: string;
  workspaceId: string;
  schemaVersion: typeof OFFLINE_SCHEMA_VERSION;
}

async function activeWorker() {
  if (typeof navigator === "undefined" || !navigator.serviceWorker) {
    return null;
  }
  const registration = await navigator.serviceWorker.getRegistration();
  return (
    navigator.serviceWorker.controller ||
    registration?.active ||
    registration?.waiting ||
    null
  );
}

export async function setNeedtOfflineScope(
  scope: Omit<NeedtOfflineScope, "schemaVersion">
) {
  const worker = await activeWorker();
  if (!worker) return;
  await postWithAck(worker, {
    type: "NEEDT_SET_OFFLINE_SCOPE",
    scope: { ...scope, schemaVersion: OFFLINE_SCHEMA_VERSION },
  });
}

/** The worker's answer, or null when none came in time. */
async function postWithAck(
  worker: ServiceWorker,
  message: unknown,
  timeoutMs = 1500
): Promise<{ left?: number } | null> {
  if (typeof MessageChannel === "undefined") return null;
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    // An open port with a listener is never released; close it either way.
    const settle = (answer: { left?: number } | null) => {
      window.clearTimeout(timeout);
      channel.port1.close();
      resolve(answer);
    };
    const timeout = window.setTimeout(() => settle(null), timeoutMs);
    channel.port1.onmessage = (event) => settle(event.data ?? {});
    worker.postMessage(message, [channel.port2]);
  });
}

/**
 * The only keys that survive a sign-out: they describe the device, not the
 * person, or they have to outlive it. Setup answers of somebody with no account
 * yet are kept for a day (`setup-drafts.ts` ends them), and every page opened
 * without a session runs this; a push token still to be released must be sent
 * after the sign-out that could not do it. Everything else in localStorage is treated as the signed-in user's,
 * so a store added later is cleared without anyone remembering to list it.
 */
export const DEVICE_PREFERENCE_KEYS: ReadonlySet<string> = new Set([
  "theme",
  "needt:quick-tip:last-shown-at",
  "needt:quick-tip:next-index",
  "ob3-draft-visitor",
  "needt.push.native.release",
]);

/**
 * `calendar-settings` holds the whole settings store, but the pre-paint theme
 * script reads the theme from it. It is cut down to the theme, which the
 * store's own `merge` fills back out with defaults.
 */
const SETTINGS_STORE_KEY = "calendar-settings";

function themeOnlySettings(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      state?: { user?: { theme?: unknown; systemTheme?: unknown } };
      version?: number;
    };
    const user = parsed?.state?.user;
    if (!user || (user.theme === undefined && user.systemTheme === undefined)) {
      return null;
    }
    return JSON.stringify({
      state: { user: { theme: user.theme, systemTheme: user.systemTheme } },
      version: parsed.version,
    });
  } catch {
    return null;
  }
}

export function clearUserScopedStorage(storage: Storage) {
  const settings = themeOnlySettings(storage.getItem(SETTINGS_STORE_KEY));
  for (let index = storage.length - 1; index >= 0; index -= 1) {
    const key = storage.key(index);
    if (key && !DEVICE_PREFERENCE_KEYS.has(key)) storage.removeItem(key);
  }
  if (settings) storage.setItem(SETTINGS_STORE_KEY, settings);
}

function clearUserStorage() {
  if (typeof window === "undefined") return;
  try {
    clearUserScopedStorage(window.localStorage);
  } catch {
    // Blocked storage holds nothing to clear.
  }
}

export async function clearNeedtOfflineData() {
  clearUserStorage();
  const worker = await activeWorker();
  if (!worker) return;
  await postWithAck(worker, { type: "NEEDT_CLEAR_OFFLINE_DATA" });
}

export const SIGN_OUT_SYNC_TIMEOUT_MS = 3000;
/* Written by PWARegister and WorkspaceProvider while the person is signed in. */
const OFFLINE_USER_ID_KEY = "needt-offline-user-id";
const ACTIVE_WORKSPACE_KEY = "needt-active-workspace-id";

/** The server answers, so a sign-out can happen. */
export async function canReachNeedt(): Promise<boolean> {
  try {
    const response = await fetch("/api/auth/session", { cache: "no-store" });
    if (!response.ok) return false;
    const session = (await response.json()) as unknown;
    return session === null || typeof session === "object";
  } catch {
    return false;
  }
}

/**
 * A page edit stays in localStorage until the server has confirmed it
 * (PageWorkspace). The `:held` copy, set aside after a change made elsewhere,
 * is offered only once and never read again, so it does not count.
 */
function hasUnsavedPageDraft(): boolean {
  const prefix = pageCollaborationDraftKey("");
  try {
    const storage = window.localStorage;
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(prefix) && !key.endsWith(":held")) return true;
    }
  } catch {
    // Blocked storage holds no drafts.
  }
  return false;
}

/**
 * Gives changes saved offline one short chance to reach the server. False when
 * something is still on this device only: signing out would lose it.
 */
export async function sendSavedChanges(
  timeoutMs = SIGN_OUT_SYNC_TIMEOUT_MS
): Promise<boolean> {
  const sent = await sendQueuedChanges(timeoutMs);
  // Read after the send: an open page may have saved its draft meanwhile.
  return sent && !hasUnsavedPageDraft();
}

async function sendQueuedChanges(timeoutMs: number): Promise<boolean> {
  try {
    const worker = await activeWorker();
    if (!worker) return true;
    /* The worker forgets its scope when the browser evicts it, and a sync
       without a scope sends nothing, so it is told again first. */
    const userId = window.localStorage.getItem(OFFLINE_USER_ID_KEY);
    const workspaceId = window.localStorage.getItem(ACTIVE_WORKSPACE_KEY);
    if (userId && workspaceId) {
      await postWithAck(worker, {
        type: "NEEDT_SET_OFFLINE_SCOPE",
        scope: { userId, workspaceId, schemaVersion: OFFLINE_SCHEMA_VERSION },
      });
    }
    const answer = await postWithAck(
      worker,
      { type: "NEEDT_SYNC_NOW" },
      timeoutMs
    );
    return answer !== null && !answer.left;
  } catch {
    // A worker that cannot sync must not keep the person signed in.
    return true;
  }
}

/**
 * Sends what it can, then clears the device. Clearing also empties the offline
 * queue, so whatever could not be sent in time is lost; that is the price of
 * leaving nothing of the account behind on a shared device.
 */
export async function prepareNeedtSignOut(
  timeoutMs = SIGN_OUT_SYNC_TIMEOUT_MS
) {
  await sendSavedChanges(timeoutMs);
  await clearNeedtOfflineData();
}

/**
 * Clears the device only when the server says nobody is signed in: NextAuth
 * answers that with an empty object. A failed request, a maintenance page or
 * any other answer proves nothing, so it leaves everything in place.
 */
export async function clearIfSignedOut(
  fetchSession: () => Promise<Response> = () =>
    fetch("/api/auth/session", { cache: "no-store" })
): Promise<boolean> {
  try {
    const response = await fetchSession();
    if (!response.ok) return false;
    const session = (await response.json()) as unknown;
    const nobody =
      session === null ||
      (typeof session === "object" &&
        !Array.isArray(session) &&
        Object.keys(session).length === 0);
    if (!nobody) return false;
  } catch {
    return false;
  }
  await clearNeedtOfflineData();
  return true;
}
