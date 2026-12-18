---
id: 20261219-claude-telegram-bot
owner: claude
branch: mac/telegram-bot-b08662
status: active
updated: 2026-12-19T12:00:00Z
objective: Any user links Telegram in ~30 s from Settings → Connections and sees/closes tasks there (/today, /tasks, /add, /settings, morning plan).
---

## Scope

- Governing plan/spec: `/home/max/hq/briefs/needt-telegram-bot.md` plus the session brief (6-digit code, VOICE.md, /settings, kill switch on).
- In scope: `src/services/channels/**`, `src/app/api/channels/**`, Telegram row in Settings → Connections, `telegram_bot` kill switch + migration, worker webhook registration, `docs/channels/VOICE.md`.
- Out of scope: other messengers, i18n of bot strings, speech-to-text provider.

## Completed

- Core: 6-digit single-use codes (collision-safe), deep link / bare digits / `/link`, 5 tries per chat per 10 min.
- Commands on the channels core: `/today`, `/tasks` (Done/Later on any open task), `/add`, `/settings` (morning time, evening on/off, pause/resume, unlink with confirm) writing `updatePlanSettings`.
- Copy per VOICE.md (Monzo stance, Linear length); error reply on internal failure.
- `telegram_bot` kill switch (migration `20261219120000_telegram_bot_on`), checked in webhook, link-code, `GET /api/channels`, daily touches.
- Worker start registers webhook (`NEXTAUTH_URL` + secret_token) and the command menu.
- Tests: `src/services/channels/__tests__/commands.test.ts` (28), routes kill switch + registration.

## Working state

- UI row built by a Sonnet worker in this worktree (src/components/**).

## Verification

- Passed: jest channels + api/channels + day-plan + worker (216), eslint on changed files.
- Not run / still required: full type-check, owner ok on VOICE samples and light/dark screenshots, review agent, CI.

## Decisions and constraints

- Pause = morningOn and eveningOn both off (same fields as the app), no new column.
- Bot strings are English (no i18n in the app yet).
- Never store or print the bot token.

## Blockers

- Owner: create the bot in BotFather and set the three env vars on app + worker in Coolify.
- Owner: "yes" on the 10 VOICE samples and on the screenshots before merge.

## Next action

- After owner ok: open PR, review, merge, check `/api/health` buildSha, then link from Settings and run `/today`.
