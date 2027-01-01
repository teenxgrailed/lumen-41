---
id: 20270101-claude-periodic-watchdog
owner: claude
branch: feat/periodic-watchdog
status: active
updated: 2027-01-01T12:30:00Z
objective: A periodic job that never ran or went quiet is visible.
---

## Scope

- In scope: one job list, run records in CronState, late jobs in admin.
- Out of scope: per-account mail sync schedules, alert channels.

## Completed

- List, records, health, admin page and tool, tests.

## Working state

- Nothing dirty.

## Verification

- Passed: Jest for the touched suites, ESLint; one run against real Redis and PostgreSQL.
- Not run locally: type check, build, the worker process.

## Decisions and constraints

- Late jobs raise a warning, never a mailed critical.
- A job added by another branch must join the list when the branches meet.

## Blockers

- None.

## Next action

- Check CI on the draft pull request.
