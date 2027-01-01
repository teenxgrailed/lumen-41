---
id: 20270101-claude-api-webhook
owner: claude
branch: feat/api-webhook-address
status: active
updated: 2027-01-01T09:00:00Z
objective: Bring back the webhook address on the Needt API sheet.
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

- A new address must be public http(s); the three webhook fields are always written together.

## Blockers

- Owner review of the pictures before merge (visible change).

## Next action

- Check CI on the draft pull request.
