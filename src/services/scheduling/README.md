# Deterministic scheduling contract

- `availableFrom`, `startDate`, and `postponedUntil` are independent lifecycle
  boundaries. A task cannot start before the latest non-null boundary.
- A soft `deadline` (and the due date it follows) is searched first as a
  boundary: the scheduler takes any work-hours slot that ends before it, relaxing
  the daily deep-work limit if that is what it takes. A date-only due date
  (UTC midnight) means the whole day in the person's zone. Only when no such
  slot exists is the task placed at the earliest slot after it, and it is
  reported in `ScheduleResult.atRisk` (`DEADLINE_AT_RISK`) rather than dropped.
- Scheduling runs for one person are serial (`user-schedule-lock.ts`): an
  in-process queue plus a Postgres advisory lock held for the whole run.
- `hardDeadline` makes `deadline` a strict completion boundary. The scheduler
  may use otherwise free time outside the selected Work Schedule only when the
  task cannot fit inside its schedule, and no generated block may end after the
  deadline.
- `isFrozen` and `scheduleLocked` describe manual placement; neither implies a
  hard deadline.

## Energy curve (soft, flag `energy_curve`, Pro)

The person picks a chronotype in Settings, Your day (`EnergyProfile`).
`load-chronotype.ts` answers it for a run, or null (flag off, Free, nothing
picked, read failed); `TaskSchedulingService` does not ask when high-energy
hours are set by hand. `engine.ts` passes the first fit through
`energy-lean.ts`: a `HIGH` or `LOW` task moves to a matching hour later on the
same day, inside work hours and before its due date. It never changes the day.
Hard deadlines, split tasks and tasks something depends on stay put. Without a
chronotype placement is exactly as before. The older `SlotScorer.ts` path
reads the same curve.

## Day focus (soft, flag `day_focus`)

The person can plan which projects a day is about (`src/services/day-focus/`).
Only `planned` focus is read (stored rows, else the weekly rotation); `worked`,
`proposed` and `dismissed` never are. Two places read it, both through
`day-focus-lean.ts`, and both do nothing when the map is empty (flag off, or no
focus planned), so placement and scores are exactly as before:

- `engine.ts` (the engine behind `TaskSchedulingService`, what runs in
  production): after the first-fit slot is found, a task with a project whose
  first-fit day plans other projects leans to the first day within 7 days that
  plans its project, if a slot exists there. No slot there, no such day, no
  project, a hard deadline, an overdue task, or a deadline within 2 local days
  of the day: the first fit stays. Focus never blocks and never moves work past
  a due date.
- `SlotScorer.ts` (used by the older `SchedulingService`): an eighth factor
  `dayFocus` (weight 1.5; 1.0 / 0.9 / 0.8 for the day's first three projects,
  0.2 for another project, 0.5 neutral), left out of the score entirely when
  the map is empty.

Frozen and locked tasks, calendar busy time, buffers, work hours, `startDate`,
`availableFrom` and `postponedUntil` are untouched. Callers checked:
`TaskSchedulingService` loads the map for 21 days and passes it in `prefs`;
`scoped-replan.ts`, `spread.ts` and `spread-capacity.ts` call the same engine
without a map (no lean); `SchedulingService` loads 14 days for the scorer.
