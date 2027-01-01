---
id: 20270101-claude-focus-modes
owner: claude
branch: feat/focus-modes-back
status: active
updated: 2027-01-01T09:00:00Z
objective: Bring back Normal, Timeout and Deep Focus before a session starts.
---

## Scope

- In scope: the v3 screen for an existing server feature, its tests and changelog fragment.
- Out of scope: plan limits, prices, flags.

## Completed

- Code, unit tests and one Playwright spec; draft pull request.

## Working state

- Nothing dirty.

## Verification

- Passed: targeted Jest suites and ESLint on the server; server behaviour run against a throwaway Postgres.
- Not run locally: type check, build, e2e (GitHub Actions on the pull request).

## Decisions and constraints

- The choice is the session strictness; Normal is the default and sends nothing new.

## Blockers

- Owner review of the pictures before merge (visible change).

## Next action

- Check CI on the draft pull request.
