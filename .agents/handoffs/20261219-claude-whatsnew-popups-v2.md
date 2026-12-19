---
id: 20261219-claude-whatsnew-popups-v2
owner: claude-sonnet-subagent
branch: feat/whatsnew-popups-v2
status: active
updated: 2026-12-19T22:00:00Z
objective: Port the approved What's new pop-ups v2 (12 feature pop-ups, notification card, Remind me menu, Settings block) behind the whats_new_v2 flag
---

## Scope

- Governing plan/spec: design in ~/whatsnew-popups (owner approved 19.12.26); PORT.md rules.
- In scope: feature pop-ups (source `feature`), `FeatureNudge` snooze/mute state, 5 `UserSettings` columns, Settings block, flag `whats_new_v2` (off), visual spec, changelog fragment.
- Out of scope: turning the flag on; relevance/plan filters (a feature is offered even if the person already uses it).

## Completed

- Schema + additive migration `20261219200000_whats_new_v2`; registry `src/lib/whats-new/features.ts`; pure eligibility `nudges.ts`; service/event wiring in `src/services/popups/popups.ts`; `FeaturePopup`, `FeatureNotice`, Settings groups (desktop and phone); art generated from the design.

## Working state

- Files expected to change: tests/visual/whatsnew-popups.spec.ts snapshots (Linux baselines come from the ci.yml workflow_dispatch, never from a local run).
- Foreign changes that must remain untouched: none.

## Verification

- Passed: tsc, jest (popups, whats-new, styles), prettier.
- Not run / still required: dom tests and eslint do not run in this checkout's node_modules (the same failures happen on origin/main); CI must run them. Visual baselines.

## Decisions and constraints

- Categories: Features = habits, daily-agent, agents-board, needs-you, ask-needt; Tips = idea-cards, focus-sounds; Integrations = calendar-sync, mail-to-tasks, mcp, open-api, telegram-bot. Defaults Pop-up / Notification / Notification.
- How often: Never also writes `productUpdates=false`, so that stays the one off switch. Weekly = at most one feature per 7 days.
- The notification card is its own component (the island has no phone sink and no custom icon).
- The switch that is on is ink (the design's accent fill was a known nit).

## Blockers

- `None`

## Next action

- Run ci.yml workflow_dispatch with `-f target_branch=codex/whatsnew-popups-v2-baselines` once the branch contains origin/main and the visual suite passes; merge the baselines PR; owner turns `whats_new_v2` on after the screenshots.
