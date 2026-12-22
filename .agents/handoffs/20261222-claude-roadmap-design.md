---
id: 20261222-claude-roadmap-design
owner: claude
branch: feat/roadmap-design
status: active
updated: 2026-12-22T03:00:00Z
objective: Roadmap timeline redesign from the owner's two references, and a real task-to-stage link (Task.roadmapStageId)
---

## Scope

- In: new stage layout (number, title, outlined pills, folder, own colour and look per stage; glow on the current one; phone menu), `Task.roadmapStageId` (additive migration), validation and clearing in the task write paths, pills = steps + linked + waiting, "Keep as roadmap" by week groups with take-out, add/remove a task on a stage, the dialog's "In stage" row, MCP create/update/get.
- Out: other screens, turning `project_roadmap` on, the ops `task.update` op (does not take the link; it only clears it on a project move).
- Replaces PR #877 (borrowing tasks by due week), which the owner rejected.

## Decisions and constraints

- Visual change: not merged and no auto-merge until the owner says yes.
- Baselines for `tests/visual/roadmap-timeline.spec.ts` come from CI (workflow_dispatch `ci.yml`, new `codex/*` target branch).
- Look shots from a static harness are in `marketing/drafts/roadmap-design-2026-12-22/`; the final shots come from `design-shots.yml`.

## Verification

- Jest: roadmap-stages, roadmap-suggest, services/roadmap, services/tasks, mcp (roadmap), connect create, roadmap stages route. CI runs the rest and the visual suite.

## Blockers

- The owner's yes on the look (PR is not merged, no auto-merge).

## Next action

- Get CI green, regenerate the roadmap visual baselines from CI, shoot light desktop and phone with `design-shots.yml`, then close #877 without merging.

## Completed

- Layout, stage colours and looks, link column, write paths, service, API, MCP, dialog row, tests (see the PR).

## Working state

- Branch `feat/roadmap-design` in worktree `/home/max/wt/roadmap-design`; the ops `task.update` op does not accept the link (only clears it on a project move).
