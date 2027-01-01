---
id: 20270101-claude-worker-cleanup
owner: claude
branch: feat/worker-cleanup
status: active
updated: 2027-01-01T11:50:00Z
objective: Expired rows are removed daily by the worker.
---

## Scope

- In scope: expired logs, idempotency records, scheduling runs; one function for the worker and the route.
- Out of scope: retention periods.

## Completed

- Worker schedule, shared function, unit and PostgreSQL tests.

## Working state

- Nothing dirty.

## Verification

- Passed: Jest for src/services/operations (including PostgreSQL), ESLint.
- Not run locally: type check, build, the worker process itself.

## Decisions and constraints

- Deletes data: the owner approves before merge.

## Blockers

- Owner approval.

## Next action

- Check CI on the draft pull request.
