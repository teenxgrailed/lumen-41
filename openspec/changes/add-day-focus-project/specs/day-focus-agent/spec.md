## ADDED Requirements

### Requirement: The Daily agent reads the week's focus

The Daily agent prompt SHALL tell the agent to read the focus for today and the next six days with `needt_day_focus_get` before it changes any dates, and `DAILY_AGENT_PROMPT_VERSION` SHALL be bumped in the same change so run reports reveal an outdated copy. If the tool is not available because the feature is off, the agent SHALL continue the run without focus and say so in one line in the report.

#### Scenario: Prompt names the tool
- **WHEN** the prompt text is generated
- **THEN** it contains `needt_day_focus_get` in the look-around step and a version newer than `2026-12-19.4`

#### Scenario: Feature off for the account
- **WHEN** the agent's tool list has no `needt_day_focus_get`
- **THEN** the run proceeds as before and the report says focus was not available

### Requirement: The agent places tasks toward their project's day

When the agent gives a date to an overdue or undated task, it SHALL prefer the nearest day inside the allowed window whose focus is the task's project. It SHALL NOT move a task past its deadline for this, SHALL NOT move a task the person dated on purpose, and SHALL leave the exact time to the scheduler as before.

#### Scenario: Undated Resale task
- **WHEN** an undated Resale task exists and Tuesday's focus is "Resale" and Monday's is "Needt"
- **THEN** the agent dates the task Tuesday

#### Scenario: Deadline before the focus day
- **WHEN** a Resale task is due Monday and the next Resale day is Tuesday
- **THEN** the agent does not move it to Tuesday

#### Scenario: No matching day
- **WHEN** no day in the window has the task's project as focus
- **THEN** the agent dates it as it would without focus

### Requirement: The agent may fill empty days, never manual ones

The agent MAY call `needt_day_focus_set` for a day that has no stored focus when the person's tasks and notes make the theme clear. It SHALL NOT change a day stored as `manual`, SHALL make at most 7 focus writes per run, and SHALL list each write in the report.

#### Scenario: Empty day with a clear theme
- **WHEN** Friday has no focus and nearly all tasks due that week belong to "Demesures"
- **THEN** the agent may set Friday to "Demesures", stored as `agent`, and the report lists it

#### Scenario: Manual day
- **WHEN** the agent tries to change a manual day
- **THEN** the call is refused with `manual_focus_protected` and the agent leaves it

### Requirement: The report states the focus

The first line of the run report summary SHALL be `Focus: <project>, <N> tasks placed` for today, or `Focus: none` when today has no focus. `data` SHALL include `focus` (`date`, `projectId`, `projectName`, `source`, `tasksPlaced`) and `weekFocus` (one entry per day read, with `date`, `projectId`, `source`, `tasksPlaced`). `tasksPlaced` for a day SHALL count the run's changes with action `moved`, `dated` or `created` whose new date is that day and whose project is that day's focus project, counted from the final state after the changes.

#### Scenario: Report with focus
- **WHEN** today's focus is "Needt" and the run dated three Needt tasks today
- **THEN** the summary starts with `Focus: Needt, 3 tasks placed` and `data.focus.tasksPlaced` is 3

#### Scenario: No focus today
- **WHEN** today has no focus
- **THEN** the summary starts with `Focus: none` and `data.focus` is null

#### Scenario: Report schema accepts the fields
- **WHEN** a run completes with `focus` and `weekFocus` in `data`
- **THEN** the hub item completes and the Connections card can show the Focus line
