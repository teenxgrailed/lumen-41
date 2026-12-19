## Context

Where the pieces live today (checked 19.12.2026 on `origin/main` 2a8ed77e7):

- Scoring: `SlotScorer.scoreSlot(slot, task)` is a weighted mean of seven factors (weights 1.0, 1.5, 0.5, 0.8, 1.2, 3.0, 1.8; sum 9.8). `deadlineProximity` carries the largest weight (3.0). `projectProximity` (0.5) only clusters tasks of one project within hours of each other, and only when `groupByProject` is on; it knows nothing about days.
- Wiring: `SchedulingService.getTimeSlotManager()` builds `TimeSlotManagerImpl(settings, calendarService, timeZone, chronotype)`, which builds `SlotScorer(settings, new Map(), timeZone, chronotype)`. `TimeSlotManager.findAvailableSlots` enumerates slots, then `scoreSlots` maps each through `slotScorer.scoreSlot` and sorts. Slots are enumerated first, so a ranking-only factor cannot remove a slot.
- Deadlines: `src/services/scheduling/README.md` fixes that a soft deadline is searched first as a boundary, with `DEADLINE_AT_RISK` when it cannot be met, and `hardDeadline` is strict. Both run before scoring picks among the surviving slots.
- Day plan: `DayPlan` / `DayPlanItem` hold the person's chosen tasks for a local date; dates are local-date keys (`habitDayKey(date, tz)`), `@db.Date`.
- Daily agent: prompt text, `DAILY_AGENT_PROMPT_VERSION` ("2026-12-19.4") and `needt_daily_agent_start` queue in `src/services/daily-agent/`.
- Home: the existing Home has a "Week ahead" tab and a "week" rail tile; Home blocks are person-level prefs in `src/lib/needt3/home-blocks.ts`.

## Goals / Non-Goals

**Goals:** one explicit, person-owned statement "this day is about X (and Y)"; a record of what was really worked on; the scheduler leans toward the plan; the Daily agent honours it and only proposes changes; the person sees and edits it on Home; all of it readable and writable from outside.

**Non-Goals:** forcing a day to be single-project; capacity quotas per project; any change to deadlines, locked or frozen tasks; letting an agent set focus; replacing or changing "Week ahead"; visual design.

## Decisions

### 1. Data: ordered focus rows with a kind, rotation resolved on read

```prisma
/// A focus project on a local date (openspec add-day-focus-project).
model UserDayFocus {
  id        String   @id @default(cuid())
  userId    String
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  date      DateTime @db.Date
  kind      String   @default("planned") // planned | worked | proposed | dismissed
  projectId String
  project   Project  @relation(fields: [projectId], references: [id], onDelete: Cascade)
  position  Int      @default(0)         // 0 = main project of the day
  note      String?                      // proposed: the agent's reason, at most 200 chars
  proposedBy String?                     // proposed: hub agent id
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@unique([userId, date, kind, projectId])
  @@index([userId, date])
  @@index([projectId])
}

/// The weekly default: weekday (1 = Monday ... 7 = Sunday) to ordered projects.
model UserDayFocusRule {
  id        String   @id @default(cuid())
  userId    String
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  weekday   Int
  projectId String
  project   Project  @relation(fields: [projectId], references: [id], onDelete: Cascade)
  position  Int      @default(0)

  @@unique([userId, weekday, projectId])
  @@index([projectId])
}
```

- **Several projects per day**, at most 3 per date and kind, ordered by `position`. Position 0 is the main one. Text columns for `kind`, no Postgres enums (house rule from add-agent-hub).
- **Kinds.** `planned`: what the person intends; the only kind the scheduler reads. `worked`: what the person says they actually worked on, normally for today and past days; history only. `proposed`: written by agents, waiting for the person; never read by the scheduler. `dismissed`: a proposal the person declined, kept for 7 days only so the agent does not suggest it again; never shown, never read.
- **Setting is a replace-set per (date, kind)**: the caller sends the ordered list of project ids for that date and kind. An empty list clears it. That keeps the call idempotent and makes reorder trivial.
- **Rotation rows are not stored per date.** The effective planned focus of a date is the stored `planned` rows if there are any, else the rotation rules for its weekday (reported with `source: "rotation"`), else none. Stored rotation rows would go stale when the rule changes and would need a job to roll forward. `worked` is never derived from rotation.
- **Who writes what.** The person (app, personal token, a chat AI acting on their word) writes `planned` and `worked`. A hub agent connection or a daily-agent run can write only `proposed`; its `set` calls are refused with `agent_proposes_only`. The person accepts a proposal (it becomes a `planned` row, appended after the existing ones, up to the cap) or dismisses it (the row becomes `dismissed`). Proposals for a date older than today are deleted lazily on read. At most 3 open proposals per date and 14 in total per person; a new one beyond that replaces the oldest of the same agent.
- A project already in `planned` for that date cannot be proposed again.
- Archived project: ignored everywhere (reads show no mark, scheduler ignores it); the row stays so un-archiving restores it. Deleted project: rows cascade away.
- Dates are the person's local dates (`habitDayKey` with their zone), never UTC days.
- Gap kept from v1: a day cannot be marked "explicitly no focus" against the rotation; clearing planned rows lets the rotation show again.

### 1b. Project cover image

Project has `color` and `icon` and no image (checked on `origin/main` 2a8ed77e7, `prisma/schema.prisma` model `Project`; `Page.coverUrl` exists but is page-only). Add, additively:

```prisma
model Project {
  // ... existing fields
  /// Same-origin path of the cover (`/api/projects/<id>/cover?v=<n>`) or null.
  coverUrl String?
  cover    ProjectCover?
}

model ProjectCover {
  projectId String   @id
  project   Project  @relation(fields: [projectId], references: [id], onDelete: Cascade)
  mimeType  String
  size      Int
  bytes     Bytes
  version   Int      @default(1)
  updatedAt DateTime @updatedAt
}
```

- Bytes live in the database like `PageAsset` and `HubItemAttachmentBlob`; no new storage system. Types `image/jpeg`, `image/png`, `image/webp`, at most 1 MB. The client crops to a square (at least 256 px) and re-encodes before upload, which also drops camera metadata. There is no server-side image library in `package.json` as of 19.12.2026, so the server validates type (magic bytes), size and dimensions only; the implementing PR may add one if it wants server resizing.
- REST: `PUT /api/projects/[id]/cover` (multipart, field `file`), `DELETE /api/projects/[id]/cover`, `GET /api/projects/[id]/cover` (bytes, `Cache-Control: private, max-age=31536000, immutable`, the `?v=` in `coverUrl` busts it). Anyone who can see the project can read the cover; only people who can edit the project can change it.
- MCP: `needt_update_project` gains `coverUrl`: an `https` image URL the server downloads once through the same guarded fetch the Pinterest import uses (public hosts only, redirects re-checked, size and type limits), or `null` to clear. The tool never keeps the remote URL, it stores the bytes. `needt_get` and `needt_list` projects carry `coverUrl`.
- The cover belongs to the project, not to the person, so members of a shared workspace see it on the project too. The focus itself stays personal.
- Fallback when no cover or the image fails to load: the project's colour with its icon, else its first letter.

### 2. Reachability

REST (session or bearer, same auth helper as `/api/day-plan`):
- `GET /api/day-focus?from=YYYY-MM-DD&to=YYYY-MM-DD[&include=counts]`, at most 62 days, default today to today+6. Each day returns `planned` (effective, with `source: "manual"|"rotation"`), `worked`, `proposed`.
- `PUT /api/day-focus` body `{ date, kind: "planned"|"worked", projectIds: string[] }`.
- `POST /api/day-focus/proposals` body `{ date, projectId, note? }` (agent connections and the person's own AI).
- `POST /api/day-focus/proposals/[id]/accept`, `DELETE /api/day-focus/proposals/[id]` (dismiss).
- `GET /api/day-focus/rotation`, `PUT /api/day-focus/rotation` body `{ rules: { "1": string[], ... "7": string[] } }` (omitted weekdays unchanged, empty list clears).

MCP (scopes `needt.read` / `needt.write`):
- `needt_day_focus_get { from?, to? }`: `{ days: [{ date, planned: [{project, source}], worked: [project], proposed: [{id, project, note, by}], taskCount? }], rotation }` with each `project` as `{ id, name, color, icon, coverUrl }`. Read-only.
- `needt_day_focus_set { date, kind, projectIds }` or `{ rotation }` (exactly one). Idempotent. Refused for hub agent connections.
- `needt_day_focus_propose { date, projectId, note? }`. The only focus write an agent can make.
- Documented in `docs/connector-api.md`; tool descriptions say what each is for and that none is the day plan (`needt_day_plan`) nor task dates.

Project access: the project must be one the person can see in a workspace they belong to. Day focus is the person's own (like `DayPlan`), so other members of a shared workspace never see it.

### 3. Scheduling: one soft factor in `SlotScorer`

Add `dayFocus` as an eighth factor. Only `planned` focus (stored rows, else rotation) is read. `worked` and `proposed` never are.

- Input: `SlotScorer` gets a `dayFocus: ReadonlyMap<string, readonly string[]>` (local date key to ordered project ids, rotation already resolved), passed down exactly the way `chronotype` is: `SchedulingService` loads the horizon's planned focus once per run (one query for rows, one for rules, merged by a pure function `resolveDayFocus`), hands it to `TimeSlotManagerImpl`, which hands it to `SlotScorer`. Empty map when the flag is off.
- Value for a (slot, task) pair, using the slot's local date:
  - no planned focus that day: `0.5` (neutral, so a person who never uses the feature sees no change);
  - task's project is the day's main project (position 0): `1.0`; second: `0.9`; third: `0.8`;
  - task has another project: `0.2`;
  - task has no project: `0.5` (neutral; unprojected work is not punished).
- Weight `1.5` as the starting value, tuned against fixtures (see tasks). Rough effect: the factor moves a slot's total by `(1.0 - 0.2) * 1.5 / 11.3 = 0.106` at most between a focus day and an off day (weights now sum to 9.8 + 1.5 = 11.3). For scale, `timePreference` loses `0.5 * 1.2 / 11.3 = 0.053` over a week of delay, and deadline proximity of a task due in 3 days swings by about `0.62 * 3.0 / 11.3 = 0.17` between today and the due day. So focus can move an undated task by a few days and a near deadline still outvotes it.
- **Deadlines win, explicitly.** The factor is forced to neutral `0.5` when the task is overdue, due within 2 local days of the slot's date, has `hardDeadline`, or is already reported `atRisk`. Deadline placement happens before scoring (README contract above), and this guard stops the penalty from nudging a near-due task away from a slot it needs.
- **Never a hard block.** Slots are enumerated before scoring and the factor only changes rank. A day with focus "Needt" and nothing in Needt still gets other projects' tasks. A task with no better slot still lands on an off day.
- Untouched: `isFrozen`, `scheduleLocked`, tasks with a fixed `scheduledStart` the person set, `startDate` / `availableFrom` / `postponedUntil` boundaries, calendar busy time, buffers, work hours.
- Interaction with `projectProximity`: unchanged (hours-level clustering). Both can agree and do not conflict.
- Day plan: `DayPlan` stays the person's own choice and focus never adds or removes a plan item. The draft builder (`src/lib/needt3/day-plan.ts`) uses the day's planned projects only as a tie-break when ranking candidates of equal rank.
- Flag `day_focus` off: loader returns an empty map; scoring is identical to today (a test asserts identical totals).
- Other callers: `scoped-replan.ts`, `spread.ts` and `spread-capacity.ts` go through `TimeSlotManager` and inherit the factor; the implementation PR lists each caller it checked.

### 4. Daily agent

`DAILY_AGENT_PROMPT_VERSION` moves from `2026-12-19.4` to the next version in the implementing PR, and the prompt gains:

- Step 2 (look around): call `needt_day_focus_get` for today and the next 6 days (planned, worked, proposed).
- Step 4 (groom): when giving a date to an overdue or undated task, prefer the nearest day within the allowed window whose planned focus includes the task's project; never move a task past a deadline for this; do not move tasks the person dated on purpose. The agent does not change focus. For a day with no planned focus where the person's tasks and notes make a theme clear, it calls `needt_day_focus_propose` (with a one-line `note`); at most 7 proposals per run, never for a project already planned that day, never a duplicate of an open proposal. It never writes `planned` or `worked`.
- Step 6 (report): the first summary line is `Focus: <projects>, <N> tasks placed` for today (project names in position order), or `Focus: none` when today has no planned focus. `data` gains `focus: { date, projects: [{ projectId, projectName }], tasksPlaced }`, `weekFocus: [{ date, projects, tasksPlaced }]` and `focusProposals: [{ date, projectId, note }]`. `tasksPlaced` counts this run's `changes` with action `moved`, `dated` or `created` whose new date is that day and whose project is one of that day's planned projects, counted from the final state after the changes.
- The person decides: a proposal is only a suggestion until accepted in the widget (or by an accepting `needt_day_focus_set` from the person's own AI).

Because `prompt.ts` is the one text every AI pastes, the change ships with the version bump so the Connections card can tell an outdated copy (existing behaviour). The prompt test asserts the new tool names, the report line and that the prompt never tells the agent to call `needt_day_focus_set`.

### 5. Widget "Week by project" (behaviour only)

Design is not in this change. It is built later in Needt Design with the owner and shipped only after his ok on screenshots (light and dark, phone and desktop). Visual rules from `docs/handoff/PORT.md` and the "four rules" in CLAUDE.md apply and are not restated here.

- Home block id `weekByProject` in `home-blocks.ts` (person-level toggle like the others), added beside the existing blocks. **"Week ahead" (tab) and the "week" rail tile are not removed or changed.** Behind flag `day_focus`, off until the owner's ok; turning it on for everyone is a separate step he approves.
- Marks: the project's cover image; fallback colour plus icon or first letter. Up to 3 marks per day; how they are arranged is a design matter.
- Planned vs worked: today and future days show `planned`; past days show `worked`, and when nothing was marked worked they show `planned` in a muted "not confirmed" state with a one-tap way to confirm or change. Today can show both.
- Proposals appear as a distinct "proposed" state on the day, accepted or dismissed from the day's panel.
- Data: one `GET /api/day-focus?include=counts` for the visible range (week, or the month grid when expanded), plus the existing task and event queries for the selected day's list.

### 6. Rollout and safety

- Migration creates the tables, adds `Project.coverUrl` (nullable) and inserts the `day_focus` FeatureFlag row disabled. No backfill. Rollback is the flag; tables stay. The cover endpoints are not behind the flag (a cover is useful on its own) but nothing renders it new until the widget ships.
- Nothing here is "live on prod" until `/api/health` `buildSha` equals the merge SHA (rule from the brief).
- Merge order: A (data, API, MCP, cover), B (scheduler), C (agent prompt), D (widget, design gate). A before B, C, D. D waits for the owner's screenshot ok.

## Risks / Trade-offs

- A soft factor may feel too weak: the person plans Tuesday = Resale and still sees Needt tasks. Mitigation: weight tunable, one constant; the widget shows what actually landed.
- Too strong and it hurts planning. Mitigation: deadline guard plus neutral for unprojected tasks.
- Planned and worked can drift apart and the person may not mark worked days. Mitigation: unconfirmed past days are shown as such, not as worked; marking is one tap.
- "Tasks placed" in the report can drift from the scheduler's later reflow. Mitigation: count from final state.
- Weekday rules in a changing time zone: rules apply to the local weekday at read time; a zone change shifts them with the person.
- Cover images stored as bytes grow the database. Mitigation: 1 MB cap, one cover per project, client-side square crop.
- An MCP cover URL goes through a server-side fetch. Mitigation: the guarded fetch used by the Pinterest import, public hosts only, type and size limits, bytes stored, remote URL never kept.

## Open questions (for the owner)

Defaults taken; none blocks PR A.
1. Cap of 3 projects per day: enough? 
2. Can a day be "no focus on purpose" against the weekly rotation? Default: no in v1; clearing a day shows the rotation again.
3. Should completing tasks of a project on a past day suggest "worked" (one tap to confirm), or stay fully manual? Default: a one-tap suggestion in the day panel, never written automatically.
