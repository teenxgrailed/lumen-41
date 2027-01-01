// The page registers /sw.js?v=<build sha>, so each deploy is a new worker and
// a new static cache; activate deletes every other cache of the older builds
// (the private, signed-in caches excepted).
const BUILD = (() => {
  try {
    return new URL(self.location.href).searchParams.get("v") || "dev";
  } catch {
    return "dev";
  }
})();
const STATIC_CACHE_NAME = `needt-static-v8-${BUILD}`;
const PRIVATE_CACHE_PREFIX = "needt-private-v5:";
const DB_NAME = "needt-offline-v2";
const DB_VERSION = 2;
const OFFLINE_SCHEMA_VERSION = 2;
const MARK_DONE_ACTION = "mark-done";
const STORE_QUEUE = "mutationQueue";
const STORE_SNAPSHOTS = "snapshots";
const STORE_META = "meta";
const STATIC_URLS = ["/manifest.webmanifest", "/icons/icon-192.png"];
// What a share sheet handed over (Web Share Target): kept here, in the private
// cache family so sign-out clears it, until the Share page has saved it.
const SHARE_CACHE_NAME = `${PRIVATE_CACHE_PREFIX}share`;
const SHARE_PATH = "/api/share-target";
const SNAPSHOT_APIS = ["/api/tasks", "/api/connect/schedule"];
const KEEP_HEADER = "x-needt-keep-offline";
const TASK_PATH = /^\/api\/tasks\/[^/]+\/?$/;
const OFFLINE_MUTATIONS = [
  { methods: new Set(["PUT", "PATCH", "DELETE"]), pattern: TASK_PATH },
  { methods: new Set(["PUT"]), pattern: /^\/api\/daily-agenda\/?$/ },
  {
    methods: new Set(["PUT"]),
    pattern: /^\/api\/pages\/[^/]+\/blocks\/?$/,
  },
];

let activeScope = null;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE_NAME).then((cache) => cache.addAll(STATIC_URLS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter(
                (key) =>
                  key !== STATIC_CACHE_NAME &&
                  !key.startsWith(PRIVATE_CACHE_PREFIX)
              )
              .map((key) => caches.delete(key))
          )
        ),
      openDb(),
    ])
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.method === "POST" && url.pathname === SHARE_PATH) {
    event.respondWith(receiveShare(request));
    return;
  }

  if (request.method === "GET" && request.mode === "navigate") {
    event.respondWith(networkFirstPrivate(request));
    return;
  }

  if (
    request.method === "GET" &&
    SNAPSHOT_APIS.some((api) => url.pathname.startsWith(api))
  ) {
    event.respondWith(snapshotFirst(request));
    return;
  }

  if (request.method !== "GET" && url.pathname.startsWith("/api/")) {
    if (isOfflineSafeMutation(request, url)) {
      event.respondWith(queueWhenOffline(request));
    }
    return;
  }

  if (
    request.method === "GET" &&
    (url.pathname.startsWith("/_next/static/") ||
      STATIC_URLS.includes(url.pathname))
  ) {
    event.respondWith(cacheFirstStatic(request));
  }
});

self.addEventListener("sync", (event) => {
  if (event.tag === "needt-sync-queue") event.waitUntil(flushQueue());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "NEEDT_SET_OFFLINE_SCOPE") {
    event.waitUntil(
      setActiveScope(event.data.scope).then(() =>
        event.ports[0]?.postMessage({ ok: true })
      )
    );
  } else if (event.data?.type === "NEEDT_CLEAR_OFFLINE_DATA") {
    event.waitUntil(
      clearOfflineData().then(() => event.ports[0]?.postMessage({ ok: true }))
    );
  } else if (event.data?.type === "NEEDT_SYNC_NOW") {
    event.waitUntil(
      flushQueue()
        .catch(() => undefined)
        .then(waitingCount)
        .then((left) => event.ports[0]?.postMessage({ ok: true, left }))
    );
  } else if (event.data?.type === "NEEDT_OFFLINE_STATE_REQUEST") {
    event.waitUntil(restoreActiveScope().then(broadcastQueueState));
  } else if (event.data?.type === "NEEDT_DROP_REFUSED") {
    event.waitUntil(dropRefused());
  }
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    data = { title: "Needt", body: event.data?.text() || "" };
  }
  const url = typeof data.url === "string" ? data.url : "/today";
  // A Focus-ended push for a task carries its id: "Mark done" completes it
  // without opening the app. (iOS shows no actions; its tap opens the Done
  // ask through the url.)
  const taskId =
    typeof data.taskId === "string" && data.taskId ? data.taskId : null;
  const options = {
    // A push must show something; a payload with no body is a bug on the
    // sending side, so the fallback only points at the app.
    body: data.body || "Open Needt to see what changed.",
    icon: "/icons/icon-192.png",
    badge: "/icons/favicon-32.png",
    // One notification per moment (the server's tag) or per URL: a repeat
    // replaces instead of stacking, and the open app can close it by tag.
    tag: typeof data.tag === "string" && data.tag ? data.tag : url,
    data: { url, taskId },
  };
  if (taskId)
    options.actions = [{ action: MARK_DONE_ACTION, title: "Mark done" }];
  event.waitUntil(
    self.registration.showNotification(data.title || "Needt", options)
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = event.notification.data;
  const target = new URL(
    (typeof raw === "string" ? raw : raw?.url) || "/today",
    self.location.origin
  );
  if (target.origin !== self.location.origin) return;
  const taskId = typeof raw === "object" && raw ? raw.taskId : null;
  if (event.action === MARK_DONE_ACTION && typeof taskId === "string") {
    // Done in the background; only a refusal (signed out, offline) brings the
    // app up on the Done ask so the tap is never lost.
    event.waitUntil(
      markTaskDone(taskId).then((ok) => (ok ? undefined : openTarget(target)))
    );
    return;
  }
  event.waitUntil(openTarget(target));
});

// The authenticated call behind "Mark done": the same task update the app
// makes, with the session cookie and the workspace the worker last served.
async function markTaskDone(taskId) {
  try {
    await restoreActiveScope().catch(() => undefined);
    const headers = { "Content-Type": "application/json" };
    if (activeScope) headers["x-workspace-id"] = activeScope.workspaceId;
    const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: "PUT",
      credentials: "same-origin",
      headers,
      body: JSON.stringify({ status: "completed" }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function openTarget(target) {
  return self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then(async (windows) => {
      const open = windows.find((client) =>
        client.url.startsWith(self.location.origin)
      );
      if (open) {
        await open.focus();
        // Move the window that is already open to the notification's page.
        if ("navigate" in open) {
          return open.navigate(target.href).catch(() => undefined);
        }
        return undefined;
      }
      return self.clients.openWindow(target.href);
    });
}

// The browser rotated the subscription: save the new one so reminders keep
// arriving. The fetches carry the session cookie.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const keyResponse = await fetch("/api/push-subscriptions", {
        credentials: "same-origin",
      });
      if (!keyResponse.ok) return;
      const { publicKey } = await keyResponse.json();
      if (!publicKey) return;
      const padding = "=".repeat((4 - (publicKey.length % 4)) % 4);
      const raw = atob(
        (publicKey + padding).replace(/-/g, "+").replace(/_/g, "/")
      );
      const subscription = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)),
      });
      await fetch("/api/push-subscriptions", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subscription.toJSON()),
      });
    })().catch(() => undefined)
  );
});

function normalizeScope(scope) {
  if (
    !scope ||
    typeof scope.userId !== "string" ||
    !scope.userId ||
    typeof scope.workspaceId !== "string" ||
    !scope.workspaceId ||
    scope.schemaVersion !== OFFLINE_SCHEMA_VERSION
  ) {
    return null;
  }
  return {
    userId: scope.userId,
    workspaceId: scope.workspaceId,
    schemaVersion: OFFLINE_SCHEMA_VERSION,
    key: `${OFFLINE_SCHEMA_VERSION}:${scope.userId}:${scope.workspaceId}`,
  };
}

async function setActiveScope(scope) {
  const nextScope = normalizeScope(scope);
  if (!nextScope) {
    await clearOfflineData();
    return;
  }
  const db = await openDb();
  const previousIdentity = await getItem(db, STORE_META, "activeIdentity");
  if (
    previousIdentity?.userId &&
    previousIdentity.userId !== nextScope.userId
  ) {
    await clearOfflineData();
  }
  const currentDb = await openDb();
  await putItem(currentDb, STORE_META, {
    key: "activeIdentity",
    userId: nextScope.userId,
    workspaceId: nextScope.workspaceId,
    updatedAt: Date.now(),
  });
  if (activeScope?.key !== nextScope.key) {
    activeScope = nextScope;
    await broadcastQueueState();
  }
}

function privateCacheName(kind) {
  return activeScope
    ? `${PRIVATE_CACHE_PREFIX}${kind}:${activeScope.key}`
    : null;
}

function scopedKey(url) {
  return activeScope ? `${activeScope.key}|${url}` : null;
}

function isOfflineSafeMutation({ method, headers }, { pathname }) {
  // A task's write without the revision it started from (a box in a document)
  // goes straight to the server: stamped and checked, it would be refused.
  if (TASK_PATH.test(pathname) && !headers.has("if-match")) return false;
  return OFFLINE_MUTATIONS.some(
    (rule) => rule.methods.has(method) && rule.pattern.test(pathname)
  );
}

async function cacheFirstStatic(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  // A proxy answering a chunk URL mid-deploy can send an HTML page with 200;
  // that must never be kept as the file.
  const type = response.headers.get("content-type") || "";
  if (response.ok && !type.includes("text/html")) {
    const cache = await caches.open(STATIC_CACHE_NAME);
    await cache.put(request, response.clone());
  }
  return response;
}

function isHtml(response) {
  return (response.headers.get("content-type") || "").includes("text/html");
}

// Pages are network-first: the server is always asked. The saved copy is only
// for a network that is gone, or for a deploy swapping containers (5xx), so
// it never wins over a working server.
async function networkFirstPrivate(request) {
  await restoreActiveScope().catch(() => undefined);
  const cacheName = privateCacheName("pages");
  const fallback = async () => {
    if (!cacheName) return undefined;
    const cache = await caches.open(cacheName);
    return cache.match(request);
  };
  try {
    // "no-cache": the HTML of a page is never taken from the browser's own
    // HTTP cache without asking the server; the copy below is only for offline.
    let response = await fetch(request, { cache: "no-cache" });
    if (response.status >= 502 && response.status <= 504) {
      // A container swap lasts a moment: ask once more before giving up.
      const first = response;
      await new Promise((resolve) => setTimeout(resolve, 400));
      response = await fetch(request, { cache: "no-cache" }).catch(() => first);
    }
    if (
      response.ok &&
      cacheName &&
      cacheName === privateCacheName("pages") &&
      isHtml(response)
    ) {
      const cache = await caches.open(cacheName);
      await cache.put(request, response.clone());
    }
    if (response.status >= 500) return (await fallback()) || response;
    return response;
  } catch {
    const cached = await fallback();
    if (cached) return cached;
    return new Response("Needt is offline. Reconnect and try again.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
}

// A share arrives as a POST with the title, text, link and files. The service
// worker keeps the files (a redirect cannot carry them) and sends the person
// to the Share page, a normal GET that signs in first when it has to.
async function receiveShare(request) {
  const id = crypto.randomUUID();
  const params = new URLSearchParams({ stash: id });
  try {
    const form = await request.formData();
    for (const key of ["title", "text", "url"]) {
      const value = form.get(key);
      if (typeof value === "string" && value) {
        params.set(key, value.slice(0, 2000));
      }
    }
    const files = form
      .getAll("files")
      .filter((file) => typeof file !== "string" && file.size > 0);
    const cache = await caches.open(SHARE_CACHE_NAME);
    await Promise.all(
      files.slice(0, 10).map((file, index) =>
        cache.put(
          `/__share/${id}/${index}`,
          new Response(file, {
            headers: {
              "content-type": file.type || "application/octet-stream",
              "x-needt-name": encodeURIComponent(file.name || `file-${index}`),
            },
          })
        )
      )
    );
    if (files.length) params.set("files", String(Math.min(files.length, 10)));
  } catch {
    params.delete("stash");
  }
  return Response.redirect(
    new URL(`/share?${params.toString()}`, self.location.origin).href,
    303
  );
}

async function snapshotFirst(request) {
  await restoreActiveScope().catch(() => undefined);
  const key = scopedKey(request.url);
  try {
    // today's tasks come from the server on every request; the snapshot is
    // read only when the network is gone
    const response = await fetch(request, { cache: "no-store" });
    if (response.ok && key) {
      const body = await response.clone().text();
      // Signed out while the answer was on its way: keep nothing of it.
      if (scopedKey(request.url) !== key) return response;
      await putSnapshot(key, body, response.headers.get("content-type"));
      const cacheName = privateCacheName("api");
      const cache = await caches.open(cacheName);
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    if (!key) return offlineJson([], "OFFLINE_SCOPE_REQUIRED", 503);
    const snapshot = await getSnapshot(key);
    if (snapshot) {
      return new Response(snapshot.body, {
        headers: {
          "content-type": snapshot.contentType || "application/json",
          "x-needt-offline": "true",
        },
      });
    }
    const cacheName = privateCacheName("api");
    const cache = await caches.open(cacheName);
    return (
      (await cache.match(request)) ||
      new Response("[]", {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-needt-offline": "true",
          "x-needt-offline-code": "OFFLINE_EMPTY",
        },
      })
    );
  }
}

async function queueWhenOffline(request) {
  await restoreActiveScope().catch(() => undefined);
  const scope = activeScope;
  const isTask = TASK_PATH.test(new URL(request.url).pathname);
  const headers = new Headers(request.headers);
  // The page says which changes to a task may wait, and what the task is
  // called in case the server refuses one later.
  const title = headers.get(KEEP_HEADER);
  headers.delete(KEEP_HEADER);
  const idempotencyKey =
    headers.get("x-idempotency-key") || crypto.randomUUID();
  headers.set("x-idempotency-key", idempotencyKey);
  if (scope) {
    headers.set("x-needt-offline-scope", scope.key);
    if (!headers.has("x-workspace-id")) {
      headers.set("x-workspace-id", scope.workspaceId);
    }
  }
  if (isTask && scope) {
    // What was kept for this task goes first, so this one follows it.
    if (await isWaiting(scope, request.url).catch(() => false))
      await flushQueue().catch(() => undefined);
    const revision = ownRevisions.get(
      `${request.url} ${headers.get("if-match")}`
    );
    if (revision) headers.set("if-match", revision);
  }
  const scopedRequest = new Request(request, { headers });
  try {
    return await fetch(scopedRequest.clone());
  } catch (error) {
    if (isTask && title === null) throw error;
    const body = await scopedRequest.clone().text();
    // Nobody to keep it for, or they signed out while it was failing.
    if (!scope || activeScope?.key !== scope.key) {
      return offlineJson(
        { queued: false, offline: true },
        "OFFLINE_SCOPE_REQUIRED",
        503
      );
    }
    const parsedBody = parseJson(body);
    await enqueue({
      id: `${scope.key}:${idempotencyKey}`,
      scopeKey: scope.key,
      userId: scope.userId,
      workspaceId: scope.workspaceId,
      schemaVersion: scope.schemaVersion,
      idempotencyKey,
      baseRevision:
        headers.get("if-match") ||
        parsedBody?.baseRevision ||
        parsedBody?.revision ||
        null,
      url: scopedRequest.url,
      method: scopedRequest.method,
      headers: Array.from(headers.entries()),
      body,
      title,
      status: "pending",
      attempts: 0,
      createdAt: Date.now(),
    });
    await self.registration.sync
      ?.register("needt-sync-queue")
      .catch(() => undefined);
    await broadcastQueueState().catch(() => undefined);
    return offlineJson(
      { queued: true, offline: true, idempotencyKey },
      "SAVED_LOCALLY",
      202
    );
  }
}

// The scope lives in memory and is gone after the browser evicts the worker;
// the identity saved with it in IndexedDB brings it back so a sync still runs.
async function restoreActiveScope() {
  if (activeScope) return activeScope;
  const db = await openDb();
  const identity = await getItem(db, STORE_META, "activeIdentity");
  const restored = identity
    ? normalizeScope({ ...identity, schemaVersion: OFFLINE_SCHEMA_VERSION })
    : null;
  if (restored && !activeScope) activeScope = restored;
  return activeScope;
}

// One pass at a time. Clearing the device stops the pass and waits for it, so
// nothing is written back after the clear and nothing of the person who left
// goes out under the next one's session.
let sending = null;
let sendingStop = null;

function flushQueue() {
  if (!sending) {
    sendingStop = new AbortController();
    sending = sendQueue(sendingStop.signal).finally(() => {
      sending = null;
      sendingStop = null;
    });
  }
  return sending;
}

async function sendQueue(signal) {
  await restoreActiveScope();
  if (!activeScope || signal.aborted) return;
  const { userId } = activeScope;
  const db = await openDb();
  // Read anew for every send: more may have been kept meanwhile. A refused
  // write does not hold up the others, only later writes to the same address.
  // Each round removes its item, sets its address aside or ends.
  const aside = new Set();
  let item;
  while (!signal.aborted && (item = await claimNextItem(db, userId, aside))) {
    await broadcastQueueState();
    if (signal.aborted) return;
    try {
      const response = await fetch(item.url, {
        method: item.method,
        headers: item.headers,
        body: item.body || undefined,
        signal,
      });
      if (response.status >= 200 && response.status < 300) {
        const saved = parseJson(await response.text());
        if (signal.aborted) return;
        await settleItem(db, item, saved?.updatedAt);
        continue;
      }
      const responseBody =
        response.status === 409
          ? parseJson(await response.clone().text())
          : null;
      const status =
        response.status === 401
          ? "sign_in_required"
          : response.status === 403
            ? "forbidden"
            : response.status === 409
              ? responseBody?.error === "OFFLINE_REPLAY_PENDING"
                ? "retry"
                : "conflict"
              : response.status >= 500
                ? "retry"
                : "rejected";
      if (signal.aborted) return;
      await updateQueueItem(db, item, {
        status,
        lastHttpStatus: response.status,
        attempts: item.attempts + 1,
      });
      // Nobody is signed in: the rest would be refused the same way.
      if (status === "sign_in_required") break;
      aside.add(item.url);
    } catch {
      if (signal.aborted) return;
      await updateQueueItem(db, item, {
        status: "retry",
        attempts: item.attempts + 1,
      });
      break;
    }
  }
  await broadcastQueueState();
}

async function updateQueueItem(db, item, patch) {
  await putItem(db, STORE_QUEUE, { ...item, ...patch, updatedAt: Date.now() });
}

async function clearOfflineData() {
  activeScope = null;
  ownRevisions.clear();
  sendingStop?.abort();
  await sending?.catch(() => undefined);
  const keys = await caches.keys();
  await Promise.all(
    keys
      .filter((key) => key.startsWith(PRIVATE_CACHE_PREFIX))
      .map((key) => caches.delete(key))
  );
  const db = await openDb();
  await clearStore(db, STORE_QUEUE);
  await clearStore(db, STORE_SNAPSHOTS);
  await clearStore(db, STORE_META);
  // Sign-out clears every scope, so this reset applies to all tabs.
  await broadcast({
    type: "NEEDT_OFFLINE_STATE",
    scopeKey: null,
    state: "idle",
    count: 0,
  });
}

/** A change to a task the server will not take: sending it again cannot help. */
function isRefusedEdit(item) {
  return (
    ["conflict", "forbidden", "rejected"].includes(item.status) &&
    TASK_PATH.test(new URL(item.url).pathname)
  );
}

function decodeTitle(title) {
  try {
    return decodeURIComponent(title || "");
  } catch {
    return "";
  }
}

/** The page has told the person about them. */
async function dropRefused() {
  await restoreActiveScope();
  if (!activeScope) return;
  const { key } = activeScope;
  const db = await openDb();
  for (const item of await getAll(db, STORE_QUEUE))
    if (item.scopeKey === key && isRefusedEdit(item))
      await deleteItem(db, STORE_QUEUE, item.id);
  await broadcastQueueState();
}

/** How many changes of the person who is signed in have not been sent. */
async function waitingCount() {
  if (!activeScope) return 0;
  const { userId } = activeScope;
  const items = await getAll(await openDb(), STORE_QUEUE).catch(() => []);
  return items.filter((item) => item.userId === userId).length;
}

async function broadcastQueueState() {
  if (!activeScope) return;
  const db = await openDb();
  const items = (await getAll(db, STORE_QUEUE)).filter(
    (item) => item.scopeKey === activeScope.key
  );
  const priority = [
    "conflict",
    "sign_in_required",
    "forbidden",
    "rejected",
    "retry",
    "syncing",
    "pending",
  ];
  const state = priority.find((value) =>
    items.some((item) => item.status === value)
  );
  // The count belongs to one workspace scope. Every tab receives the
  // broadcast, so it names the scope: a tab open on another workspace must
  // ignore it instead of showing this workspace's queue as its own.
  await broadcast({
    type: "NEEDT_OFFLINE_STATE",
    scopeKey: activeScope.key,
    state: state || "idle",
    count: items.length,
    refused: items.filter(isRefusedEdit).map((item) => decodeTitle(item.title)),
  });
}

async function broadcast(message) {
  const clients = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  clients.forEach((client) => client.postMessage(message));
}

function offlineJson(value, code, status) {
  return new Response(JSON.stringify({ ...value, code }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function parseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function putSnapshot(key, body, contentType) {
  const db = await openDb();
  await putItem(db, STORE_SNAPSHOTS, {
    key,
    body,
    contentType: contentType || "application/json",
    updatedAt: Date.now(),
  });
}

async function getSnapshot(key) {
  const db = await openDb();
  return getItem(db, STORE_SNAPSHOTS, key);
}

const SENDABLE = ["pending", "retry", "syncing", "sign_in_required"];

/** The oldest item to send, marked as being sent in the same transaction. */
function claimNextItem(db, userId, aside) {
  return inQueue(db, (store, done) => {
    const all = store.getAll();
    all.onsuccess = () => {
      const [next] = all.result
        .filter(
          (item) =>
            item.userId === userId &&
            SENDABLE.includes(item.status) &&
            !aside.has(item.url)
        )
        .sort((a, b) => a.createdAt - b.createdAt);
      if (!next) return done(null);
      const claimed = { ...next, status: "syncing", updatedAt: Date.now() };
      store.put(claimed).onsuccess = () => done(claimed);
    };
  });
}

/**
 * Revisions this device's own writes have moved on, "<address> <before>" to
 * after. A change made from the one before follows the write, it does not
 * clash with it. Somebody else's write is not here, so it still does.
 */
const ownRevisions = new Map();

/** The item is saved: it goes, and what was made on top of it follows on. */
function settleItem(db, item, updatedAt) {
  const from = item.baseRevision;
  const to = TASK_PATH.test(new URL(item.url).pathname) ? updatedAt : null;
  if (from && to) ownRevisions.set(`${item.url} ${from}`, to);
  return inQueue(db, (store, done) => {
    const all = store.getAll();
    all.onsuccess = () => {
      if (from && to)
        for (const next of all.result)
          if (
            next.id !== item.id &&
            next.scopeKey === item.scopeKey &&
            next.url === item.url &&
            next.baseRevision === from
          )
            store.put({
              ...next,
              baseRevision: to,
              headers: next.headers.map(([name, value]) => [
                name,
                name === "if-match" ? to : value,
              ]),
            });
      store.delete(item.id).onsuccess = () => done();
    };
  });
}

async function isWaiting(scope, url) {
  const items = await getAll(await openDb(), STORE_QUEUE);
  return items.some(
    (item) =>
      item.scopeKey === scope.key &&
      item.url === url &&
      SENDABLE.includes(item.status)
  );
}

async function enqueue(item) {
  const db = await openDb();
  return putItem(db, STORE_QUEUE, item);
}

/** Several steps on the queue in one transaction, so a send cannot slip between. */
function inQueue(db, steps) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_QUEUE, "readwrite");
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
    steps(transaction.objectStore(STORE_QUEUE), resolve);
  });
}

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const store of [STORE_QUEUE, STORE_SNAPSHOTS, STORE_META]) {
        if (db.objectStoreNames.contains(store)) db.deleteObjectStore(store);
      }
      db.createObjectStore(STORE_QUEUE, { keyPath: "id" });
      db.createObjectStore(STORE_SNAPSHOTS, { keyPath: "key" });
      db.createObjectStore(STORE_META, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function putItem(db, store, value) {
  return tx(db, store, "readwrite", (objectStore) => objectStore.put(value));
}

function getItem(db, store, key) {
  return tx(db, store, "readonly", (objectStore) => objectStore.get(key));
}

function getAll(db, store) {
  return tx(db, store, "readonly", (objectStore) => objectStore.getAll());
}

function deleteItem(db, store, key) {
  return tx(db, store, "readwrite", (objectStore) => objectStore.delete(key));
}

function clearStore(db, store) {
  return tx(db, store, "readwrite", (objectStore) => objectStore.clear());
}

function tx(db, store, mode, operation) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = operation(transaction.objectStore(store));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
