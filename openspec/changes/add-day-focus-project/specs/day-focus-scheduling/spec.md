## ADDED Requirements

### Requirement: The scheduler leans toward the day's planned focus projects

When a day has planned focus (stored, else rotation), the scheduling engine SHALL rank slots on that day higher for tasks of those projects (the main project highest, then the second, then the third) and lower for tasks of other projects, through one additional weighted factor in `SlotScorer`. Tasks without a project SHALL be neutral. A day without planned focus SHALL be neutral for every task. The factor SHALL use the person's local date for the slot. `worked` and `proposed` focus SHALL NOT affect scoring.

#### Scenario: Focus day pulls its tasks
- **WHEN** Tuesday's planned focus is ["Resale"], a Resale task and a Needt task are equal in priority, due date (none) and energy, and both are to be placed this week
- **THEN** the Resale task's best slot is on Tuesday and the Needt task's best slot is not on Tuesday, if another day has room

#### Scenario: Two focus projects
- **WHEN** Tuesday's planned focus is ["Resale", "Needt"] and a task of each project and a task of "Demesures" compete for Tuesday
- **THEN** the Resale and Needt tasks both rank above the Demesures task for Tuesday, and Resale at least as high as Needt

#### Scenario: Unprojected task is not punished
- **WHEN** a task has no project and the day has planned focus
- **THEN** its focus factor equals the neutral value and its score equals its score on a day with no focus

#### Scenario: Worked and proposed are ignored
- **WHEN** a day has worked ["Demesures"] and proposed ["Demesures"] but no planned focus and no rotation
- **THEN** every slot total on that day equals the total computed before this change

#### Scenario: No focus anywhere
- **WHEN** the person has set no focus and no rotation
- **THEN** every slot total equals the total computed before this change

#### Scenario: Feature flag off
- **WHEN** the `day_focus` flag is off for the account
- **THEN** every slot total equals the total computed before this change, even if focus rows exist

### Requirement: The focus never blocks a slot

The factor SHALL only change ranking. Slots SHALL be enumerated before scoring exactly as before, so a task SHALL still be placed on a day whose focus is another project when no better slot exists. A focus day with no tasks of its projects SHALL still receive other projects' tasks.

#### Scenario: Nothing in the focus project
- **WHEN** Wednesday's planned focus is ["Resale"] and Resale has no open tasks
- **THEN** Needt tasks that need a slot may still be placed on Wednesday

#### Scenario: Only one slot left
- **WHEN** the only free slot in the horizon is on a day focused on another project
- **THEN** the task is placed there

### Requirement: Deadlines win over the focus

For a task that is overdue, due within two local days of the slot's date, has a hard deadline, or is reported at risk, the focus factor SHALL be the neutral value for every slot. Deadline search, `hardDeadline` boundaries and `DEADLINE_AT_RISK` reporting SHALL behave exactly as before.

#### Scenario: Due tomorrow on an off day
- **WHEN** a Needt task is due tomorrow and tomorrow's planned focus is ["Resale"]
- **THEN** the task is placed by its deadline and priority as before

#### Scenario: Hard deadline
- **WHEN** a task has `hardDeadline` and the only slot before it is on an off day
- **THEN** it is placed there and no run result changes

#### Scenario: Far due date
- **WHEN** a Needt task is due in ten days and Tuesday's planned focus includes Needt
- **THEN** the focus factor applies to it and may move it to Tuesday

### Requirement: Manual placement is untouched

Frozen tasks, schedule-locked tasks, and tasks whose start the person set SHALL keep their slots. Calendar busy time, buffers, work hours and `startDate`, `availableFrom` and `postponedUntil` boundaries SHALL be respected as before.

#### Scenario: Locked task on an off day
- **WHEN** a locked Needt task sits on a Resale day
- **THEN** a reschedule run leaves it in place

### Requirement: The focus is read once per run

A scheduling run SHALL load the planned focus for its horizon once and use that snapshot for the whole run. Changing the focus SHALL be picked up by the next run; it SHALL NOT by itself move any task.

#### Scenario: Change then run
- **WHEN** the person changes Thursday's planned focus and then runs "Plan my day" or a reschedule
- **THEN** that run uses the new focus

#### Scenario: Change alone
- **WHEN** the person changes Thursday's planned focus and no run happens
- **THEN** no task's scheduled time changes

#### Scenario: Accepting a proposal
- **WHEN** the person accepts an agent's proposal
- **THEN** it counts as planned focus from the next run on, and not before

### Requirement: The day plan stays the person's choice

Focus SHALL NOT add or remove day plan items. When the plan draft ranks candidate tasks that are otherwise equal, tasks of the day's planned projects SHALL rank first.

#### Scenario: Draft tie-break
- **WHEN** two open tasks tie in the draft ranking and one belongs to the day's planned focus
- **THEN** that task appears first in the draft
