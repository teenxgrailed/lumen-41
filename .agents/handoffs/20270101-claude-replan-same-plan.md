---
id: 20270101-claude-replan-same-plan
owner: claude
branch: fix/replan-preview-same-plan
status: active
updated: 2027-01-01T14:00:00Z
objective: The replan preview shows what the scheduler will do.
---

## Scope

- In scope: one plan function for the run and the preview; Keep's recheck.
- Out of scope: the scheduled replan and its count.

## Completed

- computePlan / planScheduleForUser; preview on it; no staging user.

## Working state

- Nothing dirty.

## Verification

- Passed: Jest for the touched suites, PostgreSQL integration, ESLint.
- Not run locally: type check, build, e2e.

## Decisions and constraints

- A change of rules changes both the run and the preview.

## Blockers

- None.

## Next action

- The reschedule count on top of planScheduleForUser.
