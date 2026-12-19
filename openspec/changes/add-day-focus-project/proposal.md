## Why

The owner plans by theme: a day is about one or a few things (Mon Needt, Tue Resale and Needt admin, and so on) instead of every project competing every day. Needt has no such idea. The scheduler ranks slots by deadline, priority, energy and "group by project" proximity, so a week fills with whatever scores highest and the person's themes survive only if they hand-place every task. The Daily agent (PR #840, prompt in `src/services/daily-agent/prompt.ts`) grooms dates with no knowledge of the themes either. There is also no record of what was really worked on, so a plan can never be compared with what happened.

Brief: owner, 19.12.2026 (`/home/max/hq/briefs/needt-home-week-calendar.md`): a Home widget showing, for each day, which project we work on; "every day something different"; the scheduler and the Daily agent must respect it. Reference: Pinterest "Mobile calendar" (month grid of circles, today filled, "Today · 1 event and 2 tasks" line). The look is not a copy of the reference and is decided later in Needt Design.

Owner answers, 19.12.2026, folded in:
1. A day may have **several** focus projects, ordered.
2. The Daily agent **only proposes**. The person sets focus, mostly for planned days ahead ("when we want or need to work") and also for past days marked as **worked on**, so the strip can show what was really done.
3. **Keep "Week ahead"**; the new widget is added beside it.
4. Day marks use the project's **real cover image**; fallback is colour plus initial. Project has no image field today, so one is added.

## What Changes

- **Day focus (data).** Ordered focus projects per person and local date, in two kinds: `planned` (feeds the scheduler) and `worked` (history), plus `proposed` rows written by agents. Optional weekly rotation (weekday to ordered projects). Additive tables, one disabled feature flag row.
- **Project cover image.** `Project.coverUrl` and a small bytes table, upload and clear through REST and MCP.
- **API and MCP.** `GET/PUT /api/day-focus`, proposal accept and dismiss, `GET/PUT /api/day-focus/rotation`, MCP tools `needt_day_focus_get`, `needt_day_focus_set`, `needt_day_focus_propose`, documented in `docs/connector-api.md`. Everything the UI does is reachable from outside.
- **Scheduler.** One new soft factor in `SlotScorer`: a boost for tasks of a day's planned focus projects, a mild penalty for other projects. Never a hard block; deadlines win. `worked` and `proposed` never influence it.
- **Daily agent.** Prompt reads the week's focus, places tasks accordingly, proposes focus for empty days, reports "Focus: X, N tasks placed". It never writes planned or worked focus.
- **Home widget "Week by project".** Week strip (expandable to month) with project cover marks, planned and worked states, proposals to accept, today emphasised, tap a day for its tasks, "Today · N events and M tasks". Behaviour and states only here; visuals come from Needt Design with the owner's ok on screenshots before merge. "Week ahead" stays untouched.

## Capabilities

### New Capabilities
- `day-focus`: the data, kinds, precedence, rotation, proposals, REST and MCP surface
- `project-cover`: the project's cover image
- `day-focus-scheduling`: how the scheduling engine uses planned focus
- `day-focus-agent`: how the Daily agent reads, proposes and reports
- `day-focus-widget`: the Home widget behaviour and its states

### Modified Capabilities
None in `openspec/specs/` (the daily agent and day plan specs live in unarchived changes `add-schedule-agent` and `finish-today-daily-planner`; their deltas are noted in design.md).

## Impact

- Prisma: `UserDayFocus`, `UserDayFocusRule`, `ProjectCover`, `Project.coverUrl`, `FeatureFlag` row `day_focus` (off). Additive migration; no change to `Task`.
- `src/services/scheduling/`: `SlotScorer.ts`, `TimeSlotManager.ts`, `SchedulingService.ts`.
- `src/services/day-focus/` (new), `src/app/api/day-focus/`, `src/app/api/projects/[id]/cover/`, `src/services/connectors/mcp/tools.ts` (new tools, `needt_update_project` gains `coverUrl`), `docs/connector-api.md`.
- `src/services/daily-agent/prompt.ts` (+ `prompt.test.ts`, `schemas.ts`).
- `src/lib/needt3/home-blocks.ts`, `src/components/needt3/home/`, phone Home.
- Out of scope: new visuals (design gate), per-project weekly capacity targets, removing or changing "Week ahead", any change to billing or plan limits.
