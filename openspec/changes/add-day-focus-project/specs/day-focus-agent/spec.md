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

When the agent gives a date to an overdue or undated task, it SHALL prefer the nearest day inside the allowed window whose planned focus includes the task's project. It SHALL NOT move a task past its deadline for this, SHALL NOT move a task the person dated on purpose, and SHALL leave the exact time to the scheduler as before. It SHALL ignore `worked` and `proposed` focus for placement.

#### Scenario: Undated Resale task
- **WHEN** an undated Resale task exists, Tuesday's planned focus includes "Resale" and Monday's is ["Needt"]
- **THEN** the agent dates the task Tuesday

#### Scenario: Deadline before the focus day
- **WHEN** a Resale task is due Monday and the next Resale day is Tuesday
- **THEN** the agent does not move it to Tuesday

#### Scenario: No matching day
- **WHEN** no day in the window has the task's project in its planned focus
- **THEN** the agent dates it as it would without focus

### Requirement: The agent only proposes focus

The agent SHALL NOT write planned or worked focus. For a day with no planned focus where the person's tasks and notes make a theme clear, it MAY call `needt_day_focus_propose` with a date, a project and a one-line note. It SHALL make at most 7 proposals per run, SHALL NOT propose a project already planned for that day or a duplicate of an open proposal or of a proposal the person dismissed within 7 days, and SHALL list every proposal in the report. The prompt SHALL NOT instruct the agent to call `needt_day_focus_set`.

#### Scenario: Empty day with a clear theme
- **WHEN** Friday has no planned focus and nearly all tasks due that week belong to "Demesures"
- **THEN** the agent may propose "Demesures" for Friday with a note, and the report lists it

#### Scenario: Day already planned
- **WHEN** Friday's planned focus is ["Needt"]
- **THEN** the agent does not propose for Friday

#### Scenario: Agent tries to set
- **WHEN** the agent calls `needt_day_focus_set`
- **THEN** the call is refused with `agent_proposes_only` and the agent continues the run

#### Scenario: Prompt wording
- **WHEN** the prompt text is generated
- **THEN** it mentions `needt_day_focus_propose` and does not mention calling `needt_day_focus_set`

### Requirement: The report states the focus

The first line of the run report summary SHALL be `Focus: <projects>, <N> tasks placed` for today (project names in order, joined by " + "), or `Focus: none` when today has no planned focus. `data` SHALL include `focus` (`date`, `projects` as id and name pairs, `tasksPlaced`), `weekFocus` (one entry per day read, with `date`, `projects`, `tasksPlaced`) and `focusProposals` (`date`, `projectId`, `note`). `tasksPlaced` for a day SHALL count the run's changes with action `moved`, `dated` or `created` whose new date is that day and whose project is one of that day's planned projects, counted from the final state after the changes.

#### Scenario: Report with focus
- **WHEN** today's planned focus is ["Needt"] and the run dated three Needt tasks today
- **THEN** the summary starts with `Focus: Needt, 3 tasks placed` and `data.focus.tasksPlaced` is 3

#### Scenario: Two projects
- **WHEN** today's planned focus is ["Resale", "Needt"] and the run placed 2 Resale tasks and 1 Needt task today
- **THEN** the summary starts with `Focus: Resale + Needt, 3 tasks placed`

#### Scenario: No focus today
- **WHEN** today has no planned focus
- **THEN** the summary starts with `Focus: none` and `data.focus` is null

#### Scenario: Report schema accepts the fields
- **WHEN** a run completes with `focus`, `weekFocus` and `focusProposals` in `data`
- **THEN** the hub item completes and the Connections card can show the Focus line
