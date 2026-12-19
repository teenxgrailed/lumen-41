## ADDED Requirements

### Requirement: The scheduler leans toward the day's focus project

When a day has a focus project, the scheduling engine SHALL rank slots on that day higher for tasks of that project and lower for tasks of other projects, through one additional weighted factor in `SlotScorer`. Tasks without a project SHALL be neutral. A day without a focus SHALL be neutral for every task. The factor SHALL use the person's local date for the slot.

#### Scenario: Focus day pulls its tasks
- **WHEN** Tuesday's focus is "Resale", a Resale task and a Needt task are equal in priority, due date (none) and energy, and both are to be placed this week
- **THEN** the Resale task's best slot is on Tuesday and the Needt task's best slot is not on Tuesday, if another day has room

#### Scenario: Unprojected task is not punished
- **WHEN** a task has no project and the day has a focus
- **THEN** its focus factor equals the neutral value and its score equals its score on a day with no focus

#### Scenario: No focus anywhere
- **WHEN** the person has set no focus and no rotation
- **THEN** every slot total equals the total computed before this change

#### Scenario: Feature flag off
- **WHEN** the `day_focus` flag is off for the account
- **THEN** every slot total equals the total computed before this change, even if focus rows exist

### Requirement: The focus never blocks a slot

The factor SHALL only change ranking. Slots SHALL be enumerated before scoring exactly as before, so a task SHALL still be placed on a day whose focus is another project when no better slot exists. A focus day with no tasks of its project SHALL still receive other projects' tasks.

#### Scenario: Nothing in the focus project
- **WHEN** Wednesday's focus is "Resale" and Resale has no open tasks
- **THEN** Needt tasks that need a slot may still be placed on Wednesday

#### Scenario: Only one slot left
- **WHEN** the only free slot in the horizon is on a day focused on another project
- **THEN** the task is placed there

### Requirement: Deadlines win over the focus

For a task that is overdue, due within two local days of the slot's date, has a hard deadline, or is reported at risk, the focus factor SHALL be the neutral value for every slot, so the focus can neither pull the task away from a slot it needs nor push it toward one. Deadline search, `hardDeadline` boundaries and `DEADLINE_AT_RISK` reporting SHALL behave exactly as before.

#### Scenario: Due tomorrow on an off day
- **WHEN** a Needt task is due tomorrow and tomorrow's focus is "Resale"
- **THEN** the task is placed by its deadline and priority as before

#### Scenario: Hard deadline
- **WHEN** a task has `hardDeadline` and the only slot before it is on an off day
- **THEN** it is placed there and no run result changes

#### Scenario: Far due date
- **WHEN** a Needt task is due in ten days and Tuesday is a Needt day
- **THEN** the focus factor applies to it and may move it to Tuesday

### Requirement: Manual placement is untouched

Frozen tasks, schedule-locked tasks, and tasks whose start the person set SHALL keep their slots. Calendar busy time, buffers, work hours and `startDate`, `availableFrom` and `postponedUntil` boundaries SHALL be respected as before.

#### Scenario: Locked task on an off day
- **WHEN** a locked Needt task sits on a Resale day
- **THEN** a reschedule run leaves it in place

### Requirement: The focus is read once per run

A scheduling run SHALL load the focus for its horizon once and use that same snapshot for the whole run. Changing the focus SHALL be picked up by the next run; it SHALL NOT by itself move any task.

#### Scenario: Change then run
- **WHEN** the person changes Thursday's focus and then runs "Plan my day" or a reschedule
- **THEN** that run uses the new focus

#### Scenario: Change alone
- **WHEN** the person changes Thursday's focus and no run happens
- **THEN** no task's scheduled time changes

### Requirement: The day plan stays the person's choice

Focus SHALL NOT add or remove day plan items. When the plan draft ranks candidate tasks that are otherwise equal, tasks of the day's focus project SHALL rank first.

#### Scenario: Draft tie-break
- **WHEN** two open tasks tie in the draft ranking and one belongs to the day's focus project
- **THEN** the focus project's task appears first in the draft
