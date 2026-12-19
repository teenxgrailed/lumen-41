## Why

People do not open Needt every day, so tasks and memory go stale. Their own AI
(Claude, ChatGPT, Gemini) can already run on a schedule in their own
subscription and reach Needt through the MCP connector. Needt does not yet ask
them to set that up, give them a prompt that works, or show whether the run
happened. Research (Needt page "Research · Schedule agent", 19.12.26) found:
a platform's "Succeeded" does not mean the work was done; only Claude documents
MCP in scheduled runs; schedules drift and can run twice or early.

## What Changes

- **Daily agent = one hub recurrence with `purpose = "daily_agent"`.** It is
  created by the owner from Connections → AI, or by any connected AI through
  `needt_daily_agent_setup`. It opens one occurrence a day, 30 minutes before
  the time the person picked. It is assigned to "any" agent with the skill
  `needt-daily`. The person's AI registers with that skill, claims the
  occurrence, works, and completes it with a run report. No new routing.
- **Run report** = the occurrence's `result` (summary plus `data` counts and
  `promptVersion`). Completing is idempotent, so a duplicate run is a no-op.
- **Health** is computed from the occurrences, never from the platform:
  green (a run finished within 26 h of the window), yellow (the latest run was
  missed, failed, or is late), red (no finished run for over 48 h), plus
  waiting (set up, no run yet) and off.
- **Alert on yellow and red**: one push per occurrence (`pushOwnerAlert`),
  plus a Telegram line when the person has linked Telegram.
- **Prompt**: a versioned file in the repo
  (`src/services/daily-agent/prompt.ts`). One text for every AI, plus short
  notes for each platform. Sonnet is the default model and Opus is optional.
  The prompt forbids sending, paying and deleting without the person's yes.
- **Discovery**: the MCP `initialize` instructions mention the daily agent.
  `needt_daily_agent` returns its status, the prompt and the setup steps.
- **Card** "Daily agent" in Connections → AI, with a health mark, steps for
  each AI, one-click Copy, the time, the model, and pause.
- **Plans**: the daily agent recurrence works on every plan. Needt pays
  nothing, because the person's AI does the work. It is exempt from the Pro
  gate on recurrences.
- **Kill switch** `daily_agent` (FeatureFlag, on for everyone). When it is
  off, the card is hidden, the tools refuse and no occurrence opens.

## Impact

- Prisma: additive columns on `HubRecurrence`: `purpose String?`,
  `healthAlertKey String?`, and a unique `(userId, workspaceId, purpose)`.
- New: `src/services/daily-agent/*`, MCP tools in `daily-agent-tools.ts`,
  routes `/api/daily-agent` (session) and `/api/connect/daily-agent` (bearer),
  and the card component.
- Changed: `recurrences.ts` (plan exemption and kill switch),
  `worker/index.ts` (health sweep), and the MCP instructions.
- Out of scope: the Telegram adapter itself (`src/services/channels/`, PR
  #838), and the needt-plugin skill. That change is a separate PR in the
  plugin repo and needs the owner's ok.
