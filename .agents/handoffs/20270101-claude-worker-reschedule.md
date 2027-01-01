---
id: 20270101-claude-worker-reschedule
owner: claude
branch: feat/worker-reschedule
status: blocked
updated: 2027-01-01T13:30:00Z
objective: Count what a scheduled replan would change, then schedule it behind a flag.
---

## Scope

- In scope: dry run, admin preview tool, flagged 30-minute sweep.
- Out of scope: turning the flag on; the chat preview.

## Completed

- Dry run and tool (first commit); sweep behind `auto_reschedule` (second).

## Working state

- Nothing dirty.

## Verification

- Passed: Jest for the touched suites, including PostgreSQL; ESLint.
- Not run locally: type check, build, the worker process.

## Decisions and constraints

- Merge only after #1010 and #1031. The flag stays off.

## Blockers

- #1010 and #1031 must merge first; then rebase.

## Next action

- Rebase on main once both are in.
