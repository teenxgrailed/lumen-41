## Context

Where the pieces live today (checked 19.12.2026 on `origin/main` 2a8ed77e7):

- Scoring: `SlotScorer.scoreSlot(slot, task)` is a weighted mean of seven factors (weights 1.0, 1.5, 0.5, 0.8, 1.2, 3.0, 1.8; sum 9.8). `deadlineProximity` carries the largest weight (3.0). `projectProximity` (0.5) only clusters tasks of one project within hours of each other, and only when `groupByProject` is on; it knows nothing about days.
- Wiring: `SchedulingService.getTimeSlotManager()` builds `TimeSlotManagerImpl(settings, calendarService, timeZone, chronotype)`, which builds `SlotScorer(settings, new Map(), timeZone, chronotype)`. `TimeSlotManager.findAvailableSlots` enumerates slots, then `scoreSlots` maps each through `slotScorer.scoreSlot` and sorts. Slots are enumerated first, so a ranking-only factor cannot remove a slot.
- Deadlines: `src/services/scheduling/README.md` fixes that a soft deadline is searched first as a boundary, with `DEADLINE_AT_RISK` when it cannot be met, and `hardDeadline` is strict. Both run before scoring picks among the surviving slots.
- Day plan: `DayPlan` / `DayPlanItem` hold the person's chosen tasks for a local date; dates are local-date keys (`habitDayKey(date, tz)`), `@db.Date`.
- Daily agent: prompt text, `DAILY_AGENT_PROMPT_VERSION` ("2026-12-19.4") and `needt_daily_agent_start` queue in `src/services/daily-agent/`.
- Home: the existing Home has a "Week ahead" tab and a "week" rail tile; Home blocks are person-level prefs in `src/lib/needt3/home-blocks.ts`.

## Goals / Non-Goals

**Goals:** one explicit, person-owned statement "this day is about project X"; the scheduler leans toward it; the Daily agent honours it; the person sees and edits it on Home; all of it readable and writable from outside.

**Non-Goals:** forcing a day to be single-project; capacity quotas per project; any change to deadlines, locked or frozen tasks; visual design.

## Decisions

### 1. Data: two tables, rotation resolved on read

```prisma
/// One focus project for a person and a local date (openspec add-day-focus-project).
model UserDayFocus {
  id        String   @id @default(cuid())
  userId    String
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  date      DateTime @db.Date
  projectId String
  project   Project  @relation(fields: [projectId], references: [id], onDelete: Cascade)
  source    String   @default("manual") // manual | agent
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@unique([userId, date])
  @@index([projectId])
}

/// The weekly default: weekday (1 = Monday ... 7 = Sunday) to project.
model UserDayFocusRule {
  id        String   @id @default(cuid())
  userId    String
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  weekday   Int
  projectId String
  project   Project  @relation(fields: [projectId], references: [id], onDelete: Cascade)

  @@unique([userId, weekday])
  @@index([projectId])
}
```

- One project per day. Text column for `source`, no Postgres enum (house rule from add-agent-hub).
- The brief lists `source` as manual|agent|rotation. Rotation rows are **not stored**: the effective focus of a date is the stored row if any, else the rule for its weekday (reported with `source: "rotation"`), else none. Stored rotation rows would go stale the moment the rule changes and would need a job to roll them forward. The read model still exposes all three values, so clients see what the brief asked for.
- Precedence: `manual` > `agent` > `rotation`. An agent write onto a `manual` day is refused with `manual_focus_protected`; an agent may replace an `agent` row; any write replaces a derived rotation value (it creates a stored row).
- Clearing a day (`projectId: null`) deletes the stored row, which lets the rotation show again. To say "this day has no focus even though the rotation says otherwise" there is no separate state in v1 (see Open questions).
- Archived project: ignored everywhere (reads show it as no focus, scheduler ignores it); the row stays so un-archiving restores it. Deleted project: rows cascade away.
- Dates are the person's local dates (`habitDayKey` with their zone), never UTC days.

### 2. Reachability

REST (session or bearer, same auth helper as `/api/day-plan`):
- `GET /api/day-focus?from=YYYY-MM-DD&to=YYYY-MM-DD[&include=counts]`, at most 62 days, default today to today+6.
- `PUT /api/day-focus` body `{ date, projectId | null }`.
- `GET /api/day-focus/rotation`, `PUT /api/day-focus/rotation` body `{ rules: { "1": projectId|null, ... "7": ... } }` (omitted weekdays unchanged).

MCP (scopes `needt.read` / `needt.write`):
- `needt_day_focus_get { from?, to? }` returns `{ days: [{ date, project: { id, name, color, icon } | null, source: "manual"|"agent"|"rotation"|null, taskCount? }], rotation: { "1": {id,name}|null, ... } }`. Read-only.
- `needt_day_focus_set { date, projectId | null }` or `{ rotation: {...} }` (exactly one of the two). Idempotent.
- Who is "agent": a call from a hub agent connection or a daily-agent run writes `source: "agent"`; the web and phone UI and every other connection write `manual`. A person's own chat AI acting on their word is `manual`.
- Documented in `docs/connector-api.md`; tool descriptions say what it is for and that it is not the day plan (`needt_day_plan`) and not task dates.

Project access: the project must be one the person can see in a workspace they belong to. Day focus is the person's own (like `DayPlan`), so other members of a shared workspace never see it.

### 3. Scheduling: one soft factor in `SlotScorer`

Add `dayFocus` as an eighth factor.

- Input: `SlotScorer` gets a `dayFocus: ReadonlyMap<string, string>` (local date key to project id, rotation already resolved), passed down exactly the way `chronotype` is: `SchedulingService` loads the horizon's focus once per run (one query for rows, one for rules, merged by a pure function `resolveDayFocus`), hands it to `TimeSlotManagerImpl`, which hands it to `SlotScorer`. Empty map when the flag is off.
- Value for a (slot, task) pair, using the slot's local date:
  - no focus that day: `0.5` (neutral, so a person who never uses the feature sees no change);
  - task's project is the focus project: `1.0`;
  - task has another project: `0.2`;
  - task has no project: `0.5` (neutral; unprojected work is not punished).
- Weight `1.5` as the starting value, tuned against fixtures (see tasks). Rough effect: the factor moves a slot's total by `(1.0 - 0.2) * 1.5 / 11.3 = 0.106` at most between a focus day and an off day. For scale, `timePreference` loses `0.5 * 1.2 / 11.3 = 0.053` over a week of delay, and deadline proximity of a task due in 3 days swings by about `0.63 * 3.0 / 11.3 = 0.17` between today and the due day. So focus can move an undated task by a few days, and a near deadline still outvotes it.
- **Deadlines win, explicitly.** The factor is forced to neutral `0.5` when the task is overdue, due within 2 local days of the slot's date, has `hardDeadline`, or is already reported `atRisk`. Placement for deadlines happens before scoring (README contract above), and this guard stops the penalty from nudging a near-due task away from a slot it needs.
- **Never a hard block.** Slots are enumerated before scoring and the factor only changes rank. A day with focus "Needt" and nothing in Needt still gets other projects' tasks. A task with no better slot still lands on an off day.
- Untouched: `isFrozen`, `scheduleLocked`, tasks with a fixed `scheduledStart` the person set, `startDate` / `availableFrom` / `postponedUntil` boundaries, calendar busy time, buffers, work hours.
- Interaction with `projectProximity`: unchanged (hours-level clustering). Both can agree (cluster the focus project's tasks) and do not conflict.
- Day plan: `DayPlan` stays the person's own choice and focus never adds or removes a plan item. The draft builder (`src/lib/needt3/day-plan.ts`) uses the focus project only as a tie-break when ranking candidates of equal rank.
- Flag `day_focus` off: loader returns an empty map; scoring is identical to today (a test asserts byte-identical totals).
- Other callers: `scoped-replan.ts`, `spread.ts` and `spread-capacity.ts` go through `TimeSlotManager` and inherit the factor; the implementation PR lists each caller it checked.

### 4. Daily agent

`DAILY_AGENT_PROMPT_VERSION` moves from `2026-12-19.4` to the next version in the implementing PR, and the prompt gains:

- Step 2 (look around): call `needt_day_focus_get` for today and the next 6 days.
- Step 4 (groom): when giving a date to an overdue or undated task, prefer the nearest day within the allowed window whose focus is the task's project; never move a task past a deadline for this; do not move tasks the person dated on purpose. For a day with no focus, the agent may call `needt_day_focus_set` (`source` becomes `agent`) only if the person's tasks and notes make the theme clear, and never touches a `manual` day. At most 7 focus writes per run.
- Step 6 (report): the first summary line is `Focus: <project>, <N> tasks placed` for today (or `Focus: none` when the day has no focus). `data` gains `focus: { date, projectId, projectName, source, tasksPlaced }` and `weekFocus: [{ date, projectId, source, tasksPlaced }]`. `tasksPlaced` counts this run's `changes` with action `moved`, `dated` or `created` whose new date is that day and whose project is that day's focus project.
- The run's own report must not claim a placement the scheduler later undoes: counts come from the final state read after the changes.

Because `prompt.ts` is the one text every AI pastes, the change ships with the version bump so the Connections card can tell an outdated copy (existing behaviour). The prompt test asserts the new tool names and the report line.

### 5. Widget "Week by project" (behaviour only)

Design is not in this change. It is built later in Needt Design with the owner and shipped only after his ok on screenshots (light and dark, phone and desktop). Visual rules from `docs/handoff/PORT.md` and the "four rules" in CLAUDE.md apply and are not restated here.

- Home block id `weekByProject` in `home-blocks.ts` (person-level toggle like the others). Behind flag `day_focus`, off until the owner's ok; turning it on for everyone is a separate step he approves.
- Data: one `GET /api/day-focus?include=counts` for the visible range (week, or the month grid when expanded), plus the existing task and event queries for the selected day's list.
- Existing "Week ahead" tab and "week" rail tile: not removed in this change. Whether the new widget replaces or sits beside them is an open question for the owner.

### 6. Rollout and safety

- Migration creates both tables and inserts the `day_focus` FeatureFlag row disabled. No backfill. Rollback is the flag; tables stay.
- Nothing here is "live on prod" until `/api/health` `buildSha` equals the merge SHA (rule from the brief).
- Merge order: A (data, API, MCP), B (scheduler), C (agent prompt), D (widget, design gate). A before B, C, D. D waits for the owner's screenshot ok.

## Risks / Trade-offs

- A soft factor may feel too weak: the person sets Tuesday = Resale and still sees Needt tasks. Mitigation: weight tunable, one constant; the widget shows what actually landed.
- Too strong and it hurts planning. Mitigation: deadline guard plus neutral for unprojected tasks.
- "Tasks placed" in the report can drift from the scheduler's later reflow. Mitigation: count from final state.
- Weekday rules in a changing time zone: rules apply to the local weekday at read time; a zone change shifts them with the person.

## Open questions (for the owner)

1. One project per day, or up to two (for example Resale plus a small admin theme)? Default here: one.
2. May the Daily agent set the focus of an empty day on its own (source `agent`, visible and overridable), or only propose it in the report? Default here: it may set it, never over a manual day.
3. Should the new widget replace the existing "Week ahead" tab and rail tile, or be a new block beside them? Default here: new block, nothing removed.
