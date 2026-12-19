## ADDED Requirements

Design (layout, colour, motion, icons) is out of scope here. It is made in Needt Design with the owner and is merged only after his ok on screenshots. These requirements fix behaviour and states.

### Requirement: Home shows a week strip with each day's project

When the `day_focus` flag is on and the Home block `weekByProject` is shown, Home SHALL render a strip of the seven days of the current week, starting on the person's week start day. Each day SHALL show its date and the mark of its focus project (the project's icon in the project's colour; a coloured dot when the project has no icon). A day with no focus SHALL show a neutral empty mark. Colour SHALL NOT be the only carrier: the mark's icon or initial and the accessible label SHALL name the project.

#### Scenario: Week with focus
- **WHEN** Monday is "Needt", Tuesday "Resale" and the other days have no focus
- **THEN** Monday and Tuesday show their project marks and Wednesday to Sunday show the neutral empty mark

#### Scenario: Accessible label
- **WHEN** a screen reader reaches Tuesday 23 December
- **THEN** it announces the weekday and date, the focus project (or "no focus") and the task count

#### Scenario: Week start
- **WHEN** the person's week starts on Sunday
- **THEN** the strip starts on Sunday

### Requirement: Today is emphasised

The strip SHALL make the current local day clearly distinct from the others by more than colour, and SHALL keep that emphasis in the expanded month view.

#### Scenario: Today in the week
- **WHEN** Home is opened on Thursday
- **THEN** Thursday is the emphasised cell and is selected by default

#### Scenario: Today outside the shown month
- **WHEN** the person pages the month view to January
- **THEN** no cell is emphasised and a control returns to today

### Requirement: The strip expands to a month

The person SHALL be able to expand the strip to a month grid and collapse it again. The expanded grid SHALL show the same marks and the same selection rules. Expanding SHALL push the content below it down and SHALL NOT cover it. The person SHALL be able to move between months and to return to today.

#### Scenario: Expand and collapse
- **WHEN** the person expands the strip and later collapses it
- **THEN** the selected day stays selected and the strip shows the week that contains it

#### Scenario: Month marks
- **WHEN** the month grid is shown
- **THEN** every day of the month with a focus (stored or rotation) shows its mark, loaded in one request for the visible range

### Requirement: Tapping a day shows its tasks

Selecting a day SHALL show that day's tasks below the strip: for today and future days the open tasks scheduled for the day, due that day or in that day's plan; for past days the tasks completed that day. Each task SHALL open as it does elsewhere in Home. Tasks of the focus project SHALL be listed first.

#### Scenario: Select a future day
- **WHEN** the person taps Friday
- **THEN** Friday becomes selected and its tasks are listed, focus project first

#### Scenario: Past day
- **WHEN** the person taps yesterday
- **THEN** the tasks completed yesterday are listed

#### Scenario: Day with a focus but no tasks
- **WHEN** the selected day has a focus project and no tasks
- **THEN** the list shows an empty state that names the project and offers to add a task to it

### Requirement: A summary line states the day's load

Below the strip a single line SHALL read `Today · N events and M tasks` for today and `<weekday> <date> · N events and M tasks` for any other selected day, with correct singular forms ("1 event", "1 task"). N counts the day's calendar events from the local copy of the person's calendars; M counts the tasks listed for that day. The line SHALL show zero counts as "No events and no tasks" and SHALL NOT repeat a count the list already shows next to a title.

#### Scenario: Plural and singular
- **WHEN** today has 1 event and 2 tasks
- **THEN** the line reads `Today · 1 event and 2 tasks`

#### Scenario: Empty day
- **WHEN** the selected day has no events and no tasks
- **THEN** the line reads `Today · No events and no tasks` (or the dated form for another day)

### Requirement: The person sets the focus from the widget

For the selected day the widget SHALL show its focus (or "No focus") and let the person change or clear it from a project picker listing only non-archived projects they can see. The picker SHALL offer "Repeat every <weekday>", which writes the weekly rotation for that weekday. A day whose focus comes from the rotation SHALL say so, and setting it SHALL store a manual focus for that date only unless "Repeat" is chosen. A day whose focus was set by the agent SHALL say so.

#### Scenario: Set for one day
- **WHEN** the person picks "Needt" for Thursday without "Repeat"
- **THEN** only that Thursday is stored (`manual`) and other Thursdays are unchanged

#### Scenario: Repeat weekly
- **WHEN** the person picks "Resale" for Tuesday with "Repeat every Tuesday"
- **THEN** the rotation maps Tuesday to "Resale" and future Tuesdays without a stored focus show it

#### Scenario: Agent-set day
- **WHEN** the selected day's focus was set by the Daily agent
- **THEN** the panel says it was set by the agent and the person can replace it

#### Scenario: Save fails
- **WHEN** the write fails
- **THEN** the previous focus stays shown and a short error is announced

### Requirement: Every state is defined

The widget SHALL define and handle these states on phone and on desktop.

#### Scenario: Loading
- **WHEN** the range is loading
- **THEN** the dates render at once with neutral marks and no layout shift when marks arrive

#### Scenario: Empty, no projects
- **WHEN** the person has no non-archived project
- **THEN** the strip shows dates with neutral marks and one line with an action to create a project

#### Scenario: No focus anywhere
- **WHEN** projects exist but no day has a focus and there is no rotation
- **THEN** the strip shows neutral marks and the selected day's panel explains in one line that every project is treated equally, with the action to set a focus

#### Scenario: Mixed
- **WHEN** some days are manual, some agent and some rotation
- **THEN** all show their project mark and the source is visible only in the selected day's panel, not as extra clutter on every cell

#### Scenario: Project gone or archived
- **WHEN** a day's focus project is archived or lost to the person
- **THEN** the cell shows the neutral mark and the panel says the project is not available

#### Scenario: Error
- **WHEN** loading the range fails
- **THEN** the strip keeps its dates, the marks stay neutral and a retry action is offered

#### Scenario: Phone
- **WHEN** the viewport is a phone
- **THEN** the strip fills the width, cells are at least 44 px tall touch targets and the month grid expands in place

#### Scenario: Desktop
- **WHEN** the viewport is desktop
- **THEN** the widget fits the Home column or rail it is placed in, cells are keyboard-focusable with arrow-key movement, and Enter selects

### Requirement: The block can be switched off and is gated

The block SHALL appear in "Show on Home" like the other blocks and SHALL be stored in the person's `prefs.homeBlocks`. Until the owner approves the screenshots, the `day_focus` flag SHALL stay off for everyone except accounts it is explicitly enabled for.

#### Scenario: Hidden by the person
- **WHEN** the person turns the block off in "Show on Home"
- **THEN** Home no longer renders it and the setting follows them across devices

#### Scenario: Flag off
- **WHEN** the flag is off for the account
- **THEN** the block is not offered in "Show on Home" and Home renders as before
