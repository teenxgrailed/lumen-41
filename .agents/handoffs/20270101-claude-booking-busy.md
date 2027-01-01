---
id: 20270101-claude-booking-busy
owner: claude
branch: feat/booking-page-back
status: active
updated: 2027-01-01T11:30:00Z
objective: A booking page offers only time the owner really has free.
---

## Scope

- In scope: server only: busy time, buffers, the page limit, time zone checks.
- Out of scope: the settings screen, page edit/disable routes, the scheduler's behaviour.

## Completed

- Busy time read through the scheduler's helpers; integration tests under BOOKING_INTEGRATION.

## Working state

- Nothing dirty.

## Verification

- Passed: the integration file and neighbouring Jest suites against PostgreSQL, ESLint.
- Not run locally: type check, build, e2e (GitHub Actions on the pull request).

## Decisions and constraints

- All-day events that are not "free" still close their day.

## Blockers

- None.

## Next action

- The booking settings screen, once approved.
