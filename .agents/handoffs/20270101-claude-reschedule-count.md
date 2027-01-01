---
id: 20270101-claude-reschedule-count
owner: claude
branch: feat/reschedule-count
status: active
updated: 2027-01-01T14:20:00Z
objective: Count what planning everybody again would change, writing nothing.
---

## Scope

- In scope: the admin tool, on top of planScheduleForUser.
- Out of scope: any schedule.

## Completed

- needt_admin_reschedule_preview with a time budget and cursor.

## Working state

- Nothing dirty.

## Verification

- Passed: Jest, PostgreSQL integration (no writes on any table), ESLint.
- Not run locally: type check, build.

## Decisions and constraints

- Merges after the shared-plan pull request.

## Blockers

- None.

## Next action

- Run the tool in production after merge.
