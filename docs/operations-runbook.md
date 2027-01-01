# Needt operations runbook

## Coolify schedules

Configure HTTP callers with a timeout above the endpoint's internal budget:

```text
*/15 * * * * curl --fail --max-time 60 -H "x-cron-secret: $CRON_SECRET" https://needt.example/api/cron/sync-calendars
*/30 * * * * curl --fail --max-time 60 -H "x-cron-secret: $CRON_SECRET" https://needt.example/api/cron/reschedule
```

Expired rows need no schedule: the worker removes them daily at 02:30 UTC
(logs past their retention, expired idempotency records, scheduling runs older
than 30 days). `POST /api/logs/cleanup` runs the same cleanup by hand. A log
row's retention is set when it is written: error 30 days, warn 14, info 7,
debug 3, unless the log settings say otherwise. Before a log row goes it is
counted in `LogSummary` (day, level, source, kind of message; nothing about a
person), readable with `needt_admin_logs` kind `summary`. The kinds come from
`node scripts/generate-log-kinds.mjs`; run it after adding log messages.

The reschedule endpoint has a 45-second application budget, persists its
pending batch before enqueueing work, processes at most 50 users, and resumes
on the next invocation. Per-user `cronWindow:userId` deduplication makes an
interrupted batch safe to replay.

## Periodic jobs

The worker's scheduled jobs are listed in `src/lib/queue/periodic.ts`. A job is
late after two intervals without a good run (ten minutes at least), counted
from its first registration until it has run once. Late jobs show on
Admin → Operations and as `overdueJobs` in `needt_admin_overview`; they raise a
warning (Sentry and the log, no mail). A new scheduled job goes into that list.

## Backups and restore drill

Configure encrypted Coolify/PostgreSQL backups:

- daily, retained for 30 days.

The Privacy Notice (§8) promises that backups are kept for at most 30 days,
so do not add longer-lived weekly or monthly copies. Reverse-proxy and
container logs are promised the same 30-day ceiling.

Quarterly, restore the newest backup into an isolated scratch database. Never
point a running web or worker service at the scratch database.

```bash
createdb needt_restore_drill
pg_restore --clean --if-exists --no-owner --dbname needt_restore_drill backup.dump
DATABASE_URL=postgresql://.../needt_restore_drill npx prisma migrate status
DATABASE_URL=postgresql://.../needt_restore_drill npx prisma validate
psql postgresql://.../needt_restore_drill -c 'select count(*) from "User";'
psql postgresql://.../needt_restore_drill -c 'select count(*) from "Task";'
dropdb needt_restore_drill
```

Record the backup object, restore timestamp, row-count checks, migration
status, operator, and outcome. A backup is not considered verified until this
drill succeeds.

### Verified drills

- Date: 2026-08-10 (pre-release)
- Backup: `needt-prod-backups/data/coolify/backups/databases/root-team-0/postgresql-database-ey10vc8l5lirk6wp7bhld62s-ey10vc8l5lirk6wp7bhld62s/pg-dump-postgres-1786403536.dmp` (326.62 KB in R2 and local storage)
- Restore target: isolated `needt_restore_drill` database; no web or worker pointed at it
- Row counts at backup restore: `User=6`, `Task=36`; live production had the same counts during the drill
- Validation: `pg_restore --exit-on-error` passed and the restored database contained 72 completed Prisma migrations
- Operator: release owner with Codex guidance
- Outcome: passed; scratch database removed

- Date: 2026-08-04 (pre-release)
- Backup: `needt-prod-backups/data/coolify/backups/databases/root-team-0/postgresql-database-ey10vc8l5lirk6wp7bhld62s-ey10vc8l5lirk6wp7bhld62s/pg-dump-postgres-1785807621.dmp` (315.03 KB in R2)
- Restore target: isolated `needt_restore_drill` database; no web or worker pointed at it
- Row counts at backup restore: `User=6`, `Task=30`; live production had `Task=29` during the drill, indicating a post-backup change
- Validation: `prisma migrate status` found 69 migrations and reported the schema up to date; `prisma validate` passed
- Operator: release owner with Codex guidance
- Outcome: passed; scratch database and copied restore artifact removed

## Workspace rollout rollback

The `workspaces` feature flag is seeded disabled with zero-percent rollout.
Enable users through `FeatureFlagOverride` while the migration is evaluated.
To roll back application behavior, disable the flag and remove any enabled
per-user overrides. The additive workspace tables and nullable `workspaceId`
columns stay in place; legacy `userId` reads and writes remain authoritative
while the flag is off. Do not drop or rewrite the workspace migration.

## Scheduling and queue health

`/admin/operations` is admin-only and shows scheduling success by source,
queue waiting/active/failed depth, oldest waiting age, cron cursors, reaper
state, and the last safe error.

Alerts:

- waiting depth >100 or oldest job >2 minutes: warning;
- waiting depth >500 or oldest job >10 minutes: critical;
- cron age >1.5× its interval: critical;
- scheduling run `FAILED`: error.

`RUNNING` scheduling runs older than 15 minutes are failed by the reaper.
Finished runs are retained for 30 days.

## Health endpoints

Point external monitors at these; both answer 200 when healthy and 503 when not.

`GET /api/health` (web, public) checks, in one pass of about a second at worst:

- `db`: every packaged migration has run (`ok`, `migrations-pending`, `error`);
- `redis`: a `PING` with a 1 s timeout (`ok` or `fail`; `unchecked` when an
  earlier check already failed the request). Report-only: `fail` adds
  `degraded: true` but the status stays 200 and `ok` stays true;
- `buildSha` must be a Git SHA in production, else 503 before any dependency
  is touched;
- `workerBuildSha` is informational and never fails the endpoint.

`ok` is false (HTTP 503) only when `db` is not `ok` or the build SHA is
refused. During shutdown it answers `{ ok: false, draining: true }` with 503.
This endpoint is the container and proxy healthcheck, so Redis is deliberately
not part of it: a Redis blip must not pull the web container out of rotation or
block a deploy (`docker-publish.yml` reads `ok`, `db` and `buildSha`). Alert on
`redis: "fail"` / `degraded: true` in the monitor instead.

`GET /health` on the worker (`127.0.0.1:1235`, loopback only) checks:

- `redis`: a live `PING` with a 1 s timeout, reported in the body only (one
  blip must not restart-loop the worker);
- `tickAgeMs`: age of the worker's liveness tick. The tick is a 15 s timer
  that runs whether or not any job arrives and records itself only when its
  own Redis `PING` succeeds, so an idle queue never trips it, while a blocked
  event loop or a Redis that stays down does. Older than 60 s is 503.
- A worker that has not ticked yet gets a 120 s start-up grace so a cold host
  is not restarted mid-boot.

## Response security headers

Every response from the app host carries `Strict-Transport-Security:
max-age=31536000` (no `includeSubDomains`, no `preload`: other `*.needt.app`
hosts are separate apps), `X-Content-Type-Options: nosniff`,
`X-Frame-Options: SAMEORIGIN` and `Referrer-Policy:
strict-origin-when-cross-origin`. `/oauth/*` keeps its own `DENY` and
`same-origin`. The Content-Security-Policy stays report-only. If a page must
be framed from another origin, exempt that route in `src/lib/security/headers.ts`
and `next.config.js` rather than loosening the global value.

## Secrets

All secrets are runtime variables on both web and worker. Do not use Docker
build args for secrets. After any log exposure:

1. generate and install a new `NEXTAUTH_SECRET` (existing sessions expire);
2. create a new Resend key, install it, send a test message, then revoke the
   old key;
3. verify build logs and image history contain neither value;
4. record the rotation without recording secret material.

Required security/delivery variables include `RATE_LIMIT_HASH_SECRET`,
`SENTRY_DSN`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and
`VAPID_SUBJECT`.

`AI_ENCRYPTION_KEY` encrypts every stored credential (AI keys, IMAP
credentials, Google/Outlook OAuth tokens, CalDAV passwords). When it is unset
the key is derived from `NEXTAUTH_SECRET`, so rotating `NEXTAUTH_SECRET` would
make all of them unreadable. Never change `AI_ENCRYPTION_KEY` without a
re-encryption step; web and worker must hold the same value.

## Stored provider credentials

Provider tokens and CalDAV passwords in `ConnectedAccount` and NextAuth
`Account`, and the Google/Outlook OAuth client secrets and Resend API key an
admin saves in `SystemSettings`, are stored as `enc:v1:` AES-256-GCM. The
decrypt pass below covers `SystemSettings` too: an older release would send
the ciphertext to Google, Microsoft and Resend as the client secret or key. The worker encrypts any
remaining plaintext rows at every start and logs
`Provider secrets backfill finished` with per-table counts. To re-run it
without a restart, as an admin at needt.app in the browser console:

```js
await fetch("/api/admin/provider-secrets", {
  method: "POST",
  body: JSON.stringify({ direction: "encrypt" }),
}).then((r) => r.json());
```

### Key fingerprint check

Web and worker must derive the same key. In Coolify, open each application
(web and worker) → Terminal (or `docker exec -it <container> sh` on the host)
and run:

```sh
node -e 'const c=require("crypto");const n=process.env.AI_ENCRYPTION_KEY?"AI_ENCRYPTION_KEY":process.env.NEXTAUTH_SECRET?"NEXTAUTH_SECRET":null;if(!n){console.log("NO KEY");process.exit(1)}const k=c.createHash("sha256").update(process.env[n]).digest();console.log(n,c.createHash("sha256").update(k).digest("hex").slice(0,12))'
```

It prints the source variable and a 12-character fingerprint of the derived
key (a hash of the key, safe to paste). Both containers must print the same
line; `NO KEY` means the worker will refuse to start.

### Rollback past the encryption release

Releases before provider-secret encryption send stored values to Google,
Microsoft and CalDAV as they are. Redeploying such an image while rows are
encrypted, or without first stopping the worker, breaks every calendar, mail
and task integration until each user reconnects. In this order:

1. Coolify → worker application → **Stop**. A running worker of the new
   release re-encrypts everything at its next start.
2. As an admin at needt.app, in the browser console (the web app of the new
   release must still be running):

   ```js
   await fetch("/api/admin/provider-secrets", {
     method: "POST",
     body: JSON.stringify({ direction: "decrypt" }),
   }).then((r) => r.json());
   ```

   Check that every table reports `failed: 0`.

3. Redeploy the previous image for web and worker together, then start the
   worker.

## External prerequisites

- Google domain verification: owner — product administrator.
- Microsoft Graph admin consent: owner — Azure tenant administrator.

Realtime Google/Outlook webhooks remain disabled until those external checks
are complete. Polling sync remains the supported fallback.
