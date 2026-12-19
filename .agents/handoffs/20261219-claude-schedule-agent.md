---
id: 20261219-claude-schedule-agent
owner: claude
branch: feat/schedule-agent
status: active
updated: 2026-12-19T18:00:00Z
objective: The person's own AI visits Needt daily through the connector, grooms tasks and memory, leaves a run report, and Needt shows green/yellow/red health.
---

## Scope

- Governing plan/spec: openspec/changes/add-schedule-agent; brief /home/max/hq/briefs/needt-schedule-agent.md
- In scope: daily agent recurrence (purpose daily_agent), health, alerts, prompt, MCP tools, REST, Connections card.
- Out of scope: src/services/channels/ (Telegram bot, PR #838; used only via sendChannelTouch); needt-plugin skill (separate PR, owner ok needed); Ask Needt chat fixes (PR #839).

## Completed

- Research page in Needt: "Research · Schedule agent" (cmxtpa74q0005p501b1rbkaul).
- Branch feat/schedule-agent: migration, services, tools, routes, card, tests.

## Working state

- Files currently dirty or expected to change: none after commit.
- Foreign changes that must remain untouched: none.

## Verification

- Passed (cec6d2df2): tsc --noEmit (NODE_OPTIONS=--max-old-space-size=7000); jest daily-agent, agent-hub, connectors (51 suites, 759 tests). Review fixes H1–H2, M1–M7, M9, L done.
- Not run / still required: eslint (local eslint-patch broken; CI is the check); visual baselines need regeneration (new card); live run on owner account.

## Decisions and constraints

- Daily agent recurrences are exempt from the Pro recurrence gate (Needt pays nothing; brief: ship to all).
- Health is decided only from Needt occurrences, never from the platform's "succeeded".
- Visual merge only after owner ok on light+dark screenshots.

## Blockers

- Owner ok on card screenshots before merge.

## Next action

- PR #840 open. Baseline dispatch run 50423281691 → branch codex/daily-agent-baselines-1219; cherry-pick its commit, send connections-daily-agent-{dark,light}.png to the owner, merge on his ok, check /api/health buildSha.
- needt-plugin: local commit 4c614a9 on feat/daily-agent-setup (/home/max/wt/needt-plugin-daily), not pushed: needs owner ok.
- Ask Needt fixes: PR #839.
