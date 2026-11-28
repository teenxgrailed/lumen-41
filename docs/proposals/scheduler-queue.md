# Scheduler queue after launch: proposal for Main (2026-11-28)

Proposal only. Owner decision 15.11: no feature flags, so anything visible needs
the owner's ok. Scoped replan (`taskIds`) already shipped in #728.

## A. Quiet archive

Open task overdue more than 4 days with no movement is archived on its own. Home
shows one row, "N tasks moved to archive", with one-click restore.

- Reuse: `Task.isArchived` / `archivedAt` and `src/services/day-plan/someday.ts`
  (`cleanupSomeday`, `restoreSomeday`) exist.
- Data: one additive column `Task.archivedReason String?` (`auto_stale`), expand
  only. Not `somedayReason`: that is the someday bucket, a different promise.
- Rule: `max(updatedAt, lastScheduled)` and `dueDate`/`scheduledEnd` all older
  than 4 days; not completed, not `scheduleLocked`, not blocking others, not
  assigned to a teammate. Recurring: archive the occurrence, keep the series.
- Trigger: daily BullMQ job in `src/worker/` at the person's 04:00 local, plus the
  `src/app/api/cron/` safety net. Idempotent. Each run writes one
  `AutoArchiveRun {userId, runAt, taskIds[], seenAt?, restoredAt?}`; Home reads it.
- Restore: `POST /api/tasks/auto-archive/restore {runId, taskIds?}` clears the
  archive fields, keeps dates; then scoped replan on those ids. Mirror it on
  `/api/connect/` and MCP. Archived tasks stay listable (`archived=true`).
- VISIBLE CHANGE: the Home row (`src/components/needt3/**`) shows every user
  something new, and tasks leaving lists without a click is the biggest trust
  risk. Not on for everyone without the owner's ok. Safe order: ship the job as
  dry-run (records would-archive ids, archives nothing), owner reads real counts,
  then switches it on. Dry-run is a job mode, not a per-user flag.
- Estimate: 1.5 to 2 days backend + tests, 0.5 day Home row (Home is another
  PR's area).

## B. Goal sessions (Motion-style chunking)

Goal volume ("3h/week" in 30-min blocks, or "N sessions by deadline"), placed
deterministically, previewed, kept with Keep; "At risk" if it does not fit.

- Data: `Goal` exists. Add `GoalSessionPlan {goalId, userId, kind:
weekly_minutes|n_sessions, minutesPerWeek?, sessions?, sessionMinutes=30,
deadline?, active}`. Sessions are ordinary `Task` rows linked to the goal,
  auto-scheduled, `duration = sessionMinutes`, so calendar, undo and MCP work
  unchanged. Materialised for the next 22 days, never past the deadline.
- Scheduler fit: no new engine. `TaskSchedulingService` already chunks
  (`minChunkMinutes`) and sets `scheduleAtRisk`. Preview reuses the scoped path
  (`createScopedReschedulePreview`): the token holds exactly the new session ids,
  Keep writes them, Undo removes them. Same inputs give the same plan (order by
  start, then id).
- Weekly job tops up next week on Sunday, never moves a kept session. Missed
  sessions are not carried as debt (to confirm with the owner).
- At risk: minutes still needed before the deadline minus free capacity
  (`src/services/scheduling/capacity.ts`) below zero, shown with hours short in
  the preview before Keep.
- UI (preview card, goal row) is visible: owner ok and a PORT.md pass first.
- Estimate: 3 to 4 days backend (model, materialiser, preview/apply/undo, weekly
  top-up, tests) + 2 to 3 days UI = about 6 to 7 days.
- Open: daily load cap for sessions? partial sessions count toward the target?

## Order

1. Quiet archive dry-run job (invisible). 2. Owner reads counts, decides, then the
   Home row. 3. Goal sessions backend, then UI.
