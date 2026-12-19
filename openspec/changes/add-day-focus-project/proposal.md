## Why

The owner plans by theme: each day belongs to one thing (Mon Needt, Tue Resale, and so on) instead of every project competing every day. Needt has no such idea. Today the scheduler ranks slots by deadline, priority, energy and "group by project" proximity, so a week fills with whatever scores highest and the person's themes only survive if they hand-place every task. The Daily agent (PR #840, prompt in `src/services/daily-agent/prompt.ts`) grooms dates with no knowledge of the themes either.

Brief: owner, 19.12.2026 (`/home/max/hq/briefs/needt-home-week-calendar.md`): a Home widget showing, for each day, which project we work on; "every day something different"; the scheduler and the Daily agent must respect it. Reference: Pinterest "Mobile calendar" (month grid of circles, today filled, "Today · 1 event and 2 tasks" line). The look is not a copy of the reference and is decided later in Needt Design.

## What Changes

- **Day focus (data).** A focus project per person and local date, plus an optional weekly rotation (weekday to project). Two additive tables, one disabled feature flag row.
- **API and MCP.** `GET/PUT /api/day-focus`, `GET/PUT /api/day-focus/rotation`, MCP tools `needt_day_focus_get` and `needt_day_focus_set`, documented in `docs/connector-api.md`. Everything the UI can do is reachable from outside.
- **Scheduler.** One new soft factor in `SlotScorer`: a boost for tasks of the day's focus project, a mild penalty for tasks of other projects on that day. Never a hard block; deadlines win by construction and by an explicit guard.
- **Daily agent.** Prompt reads the week's focus, prefers focus days when it dates tasks, may fill days that have no focus, and reports "Focus: X, N tasks placed". Prompt version bump.
- **Home widget "Week by project".** Week strip, expandable to month; a project mark and colour on each day; today emphasised; tap a day to see its tasks; a "Today · N events and M tasks" line. Behaviour and states only here; visuals come from Needt Design with the owner's ok on screenshots before merge.

## Capabilities

### New Capabilities
- `day-focus`: the data, precedence rules, REST and MCP surface
- `day-focus-scheduling`: how the scheduling engine uses the focus
- `day-focus-agent`: how the Daily agent reads, sets and reports it
- `day-focus-widget`: the Home widget behaviour and its states

### Modified Capabilities
None in `openspec/specs/` (the daily agent and day plan specs live in unarchived changes `add-schedule-agent` and `finish-today-daily-planner`; their deltas are noted in design.md).

## Impact

- Prisma: `UserDayFocus`, `UserDayFocusRule`, `FeatureFlag` row `day_focus` (off). Additive migration, no change to `Task` or `Project`.
- `src/services/scheduling/`: `SlotScorer.ts`, `TimeSlotManager.ts`, `SchedulingService.ts` (load the horizon's focus once per run and pass it down like `chronotype`).
- `src/services/day-focus/` (new), `src/app/api/day-focus/`, `src/services/connectors/mcp/tools.ts`, `docs/connector-api.md`.
- `src/services/daily-agent/prompt.ts` (+ `prompt.test.ts`).
- `src/lib/needt3/home-blocks.ts`, `src/components/needt3/home/`, phone Home.
- Out of scope: new visuals (design gate), per-project weekly capacity targets, focus on shared-workspace projects for other members, any change to billing or plan limits.
