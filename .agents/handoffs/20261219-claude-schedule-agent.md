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

## Handoff 19.12.26 ~04:30 (limits running out)

State:
- #840 (feat/schedule-agent): backend + MCP tools + routes; the card UI is hidden until the setup mini-game (owner decision). Latest commit b5fba739a = prompt 2026-12-19.4 (evidence-only done, mail/calendar read-only, toConfirm, corrected Claude steps). CI was running quality-gates.
- #839 (fix/ask-chat-history): green, CLEAN. The owner confirmed the prod disk is OK.
- needt-plugin PR #10 (0.21.0) is open. Merge it only after #840 is on prod. The eval (eval/results-0.21.0.md) has not run, so release.sh refuses until it does.
- ~/.claude/CLAUDE.md (server): rule added that chats write into Needt for the daily agent.
- Session cron e7e767d4 (this session only): daily scheduler review at 09:13 Berlin. It dies with the session; re-create it if needed (memory: scheduler-improvements-no-ask).

Next:
1. #840 CI green → merge #839 and #840 together (one deploy).
2. Prod /api/health buildSha = merge sha.
3. Create the owner's Claude scheduled task: Scheduled → New → Set up manually. Settings: no repository; prompt from needt_daily_agent include prompt (after needt_daily_agent_setup 07:00); Daily 07:00; Sonnet; mode Auto; Needt connector on. Owner-approved (head chat). Run now once and check health green.
4. After the first green night, pause one night (yellow check), then resume.
5. Setup mini-game PR. Real Claude screenshots are in ../daily-agent-game-stash/shots/ (crop the personal sidebar). The card spec with the visual test is in ../daily-agent-game-stash/connections.spec.ts.with-card. Connector page screenshot: from Anthropic docs (the browser is blocked on customize).
