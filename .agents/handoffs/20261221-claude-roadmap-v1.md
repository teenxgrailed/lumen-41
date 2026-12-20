---
id: 20261221-claude-roadmap-v1
owner: claude
branch: feat/project-roadmap
status: active
updated: 2026-12-21T00:30:00Z
objective: Roadmap v1 (stage timeline, 3 sources, folder looks, pin, MCP tools) behind the project_roadmap flag
---

## Scope

- In: `Task.isMilestone/roadmapOrder`, `UserRoadmapPref`, `services/roadmap`, `/api/roadmap`, `needt_roadmap_get/set`, `needt_update_task` milestone fields, `/roadmap` place, project Roadmap tab (flag on), sidebar item.
- Out: phone layout (//todo), turning the flag on (owner, from Admin), editing milestones in the task dialog.

## Verification

- Jest: roadmap-stages, services/roadmap, mcp (all), tasks, robots, flag cache. CI runs the rest.
