---
id: 20261219-claude-project-ai-chat
owner: claude
branch: feat/project-ai-chat
status: active
updated: 2026-12-19T15:00:00Z
objective: Every Needt project has a "Chat with AI" entry point with a server-built brief, reachable from the app, the API and MCP
---

## Scope

- Governing plan/spec: owner request 19.12.26 (relayed by the head chat), resale project with Needt-budget as the first case.
- In scope: `src/services/projects/ai-prompt.ts`, `GET /api/projects/[id]/ai-prompt`, MCP `needt_project_prompt`, desktop button (`ProjectAiMenu` beside the project ⋯), phone item in the project ⋯ sheet.
- Out of scope: daily agent (`src/services/daily-agent/`, another session), storing an explicit project↔connector link.

## Completed

- Service, route, MCP tool, UI, Jest tests (service, route, MCP), changelog fragment, docs/connector-api.md row.

## Working state

- Files currently dirty or expected to change: only this branch's files.
- Foreign changes that must remain untouched: none.

## Verification

- Passed: tsc (full), eslint on changed files, jest for projects/mcp/work/phone tasks (400), full unit suite (see PR).
- Not run / still required: owner ok on light/dark screenshots before merge; prod disk ≥10 GB check via head chat before merge.

## Decisions and constraints

- Connectors are inferred from the project's own words (name, description, page titles) and offered only if available to the person (Needt-budget needs the `budget_module` flag); the prompt tells the AI to use them only if connected. No schema change.
- Memories: only lines that mention a word of the project name, never sensitive ones, and only when "Let Needt learn about me" is on (`listMemoriesForUse`).
- Private pages are left out entirely (titles too). Task text is flattened to one line and declared data.
- Prompts over 6000 chars are not put in the launch URL: the app copies the brief and opens the AI with a short paste line.

## Blockers

- Owner ok on screenshots (UI part).

## Next action

- After the owner's ok and a disk check: merge the PR, check `/api/health` buildSha, open the Resale project and try Open in Claude.
