---
id: 20270101-claude-auto-plan-hourly
owner: claude
branch: feat/auto-plan-hourly
status: blocked
updated: 2027-01-01T15:00:00Z
objective: Plan everybody again once an hour, visibly and undoably, behind a flag.
---

## Scope

- In scope: hourly sweep, Undo, the line that says what moved.
- Out of scope: replanning after an edit (#1028); turning the flag on.

## Completed

- Sweep, run through schedule.auto, notice with Undo, tests.

## Working state

- Nothing dirty.

## Verification

- Passed: Jest, one PostgreSQL cycle (run, undo, respected), ESLint.
- Not run locally: type check, build, the worker process, the notice in a browser.

## Decisions and constraints

- After an Undo, no automatic run for that person for 24 hours.

## Blockers

- #1053 and #1031 merge first.

## Next action

- Rebase once the shared plan and the undo fix are in.
