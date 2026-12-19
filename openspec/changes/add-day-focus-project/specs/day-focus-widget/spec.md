## ADDED Requirements

Design (layout, colour, motion, how several marks are arranged) is out of scope here. It is made in Needt Design with the owner and is merged only after his ok on screenshots. These requirements fix behaviour and states. The existing "Week ahead" tab and "week" rail tile are not changed or removed by this widget.

### Requirement: The widget is added beside "Week ahead"

When the `day_focus` flag is on, Home SHALL offer a new block `weekByProject` ("Week by project"). The existing "Week ahead" tab and the "week" rail tile SHALL keep working exactly as before, whether or not the new block is shown. The new block SHALL be switchable in "Show on Home" like the others, stored in the person's `prefs.homeBlocks`.

#### Scenario: Both present
- **WHEN** the flag is on and the block is shown
- **THEN** Home shows the new block and "Week ahead" still opens its own view

#### Scenario: Hidden by the person
- **WHEN** the person turns the block off in "Show on Home"
- **THEN** Home no longer renders it, "Week ahead" is unaffected, and the setting follows the person across devices

#### Scenario: Flag off
- **WHEN** the flag is off for the account
- **THEN** the block is not offered in "Show on Home" and Home renders as before

### Requirement: Home shows a week strip with each day's projects

The block SHALL render a strip of the seven days of the current week, starting on the person's week start day. Each day SHALL show its date and the marks of its projects, up to 3, main project first. A mark SHALL be the project's cover image; a project without a cover, or whose cover fails to load, SHALL show its colour with its icon, or with the first letter of its name when it has no icon. A day with nothing to show SHALL show a neutral empty mark. Colour or image SHALL NOT be the only carrier: each cell's accessible label SHALL name its projects.

#### Scenario: Week with focus
- **WHEN** Monday is planned ["Needt"], Tuesday ["Resale", "Needt"] and the other days have none
- **THEN** Monday shows one mark, Tuesday two (Resale first) and Wednesday to Sunday the neutral empty mark

#### Scenario: Cover image
- **WHEN** a day's project has a cover
- **THEN** its mark is that image

#### Scenario: No cover
- **WHEN** a project has no cover
- **THEN** its mark is its colour with icon or first letter, and no broken image appears

#### Scenario: Accessible label
- **WHEN** a screen reader reaches Tuesday 23 December
- **THEN** it announces the weekday and date, the projects (or "no focus"), whether they are planned or worked, and the task count

#### Scenario: Week start
- **WHEN** the person's week starts on Sunday
- **THEN** the strip starts on Sunday

### Requirement: Planned and worked are told apart

Today and future days SHALL show their planned projects. Past days SHALL show their worked projects. A past day with no worked projects but with planned ones SHALL show the planned marks in a visibly "not confirmed" state, never as if they had been worked. Today SHALL show planned marks, and worked marks as well once any exist. The day panel SHALL name each row "Planned" and "Worked on".

#### Scenario: Past day, worked marked
- **WHEN** yesterday was planned ["Needt"] and marked worked ["Demesures"]
- **THEN** yesterday's cell shows Demesures and the panel shows both rows

#### Scenario: Past day, not confirmed
- **WHEN** a past day has planned ["Needt"] and no worked marks
- **THEN** its cell shows Needt in the not-confirmed state and the panel offers "Worked on this" and "Change"

#### Scenario: Past day, nothing
- **WHEN** a past day has neither
- **THEN** its cell is neutral and the panel offers "Mark what you worked on"

#### Scenario: Future day
- **WHEN** a future day has worked rows (set early)
- **THEN** the cell still shows planned, and the worked row is not shown until the day starts

### Requirement: Today is emphasised

The strip SHALL make the current local day clearly distinct from the others by more than colour, and SHALL keep that emphasis in the expanded month view. Today SHALL be selected by default.

#### Scenario: Today in the week
- **WHEN** Home is opened on Thursday
- **THEN** Thursday is the emphasised cell and is selected

#### Scenario: Today outside the shown month
- **WHEN** the person pages the month view to January
- **THEN** no cell is emphasised and a control returns to today

### Requirement: The strip expands to a month

The person SHALL be able to expand the strip to a month grid and collapse it again. The grid SHALL show the same marks and follow the same planned and worked rules. Expanding SHALL push the content below it down and SHALL NOT cover it. The person SHALL be able to move between months and return to today.

#### Scenario: Expand and collapse
- **WHEN** the person expands the strip and later collapses it
- **THEN** the selected day stays selected and the strip shows the week that contains it

#### Scenario: Month marks
- **WHEN** the month grid is shown
- **THEN** every day with focus shows its marks, loaded in one request for the visible range

### Requirement: Tapping a day shows its tasks

Selecting a day SHALL show that day's tasks below the strip: for today and future days the open tasks scheduled for the day, due that day or in that day's plan; for past days the tasks completed that day. Each task SHALL open as it does elsewhere in Home. Tasks of the day's main project SHALL be listed first, then the other focus projects, then the rest.

#### Scenario: Select a future day
- **WHEN** the person taps Friday
- **THEN** Friday becomes selected and its tasks are listed, focus projects first

#### Scenario: Past day
- **WHEN** the person taps yesterday
- **THEN** the tasks completed yesterday are listed

#### Scenario: Focus but no tasks
- **WHEN** the selected day has planned focus and no tasks
- **THEN** the list shows an empty state that names the main project and offers to add a task to it

### Requirement: A summary line states the day's load

Below the strip a single line SHALL read `Today · N events and M tasks` for today and `<weekday> <date> · N events and M tasks` for any other selected day, with correct singular forms ("1 event", "1 task"). N counts the day's calendar events from the local copy of the person's calendars; M counts the tasks listed for that day. Zero counts SHALL read "No events and no tasks".

#### Scenario: Plural and singular
- **WHEN** today has 1 event and 2 tasks
- **THEN** the line reads `Today · 1 event and 2 tasks`

#### Scenario: Empty day
- **WHEN** the selected day has no events and no tasks
- **THEN** the line reads `Today · No events and no tasks` (or the dated form for another day)

### Requirement: The person sets focus from the widget

For the selected day the panel SHALL let the person set the planned list (and, for today and past days, the worked list) from a project picker listing only non-archived projects they can see, up to 3, reorderable, each row showing the project's mark. The picker SHALL offer "Repeat every <weekday>" for planned focus, which writes the weekly rotation for that weekday. A day whose planned focus comes from the rotation SHALL say so, and setting it SHALL store planned focus for that date only unless "Repeat" is chosen.

#### Scenario: Plan a day ahead
- **WHEN** the person picks "Needt" then "Resale" for next Thursday without "Repeat"
- **THEN** only that Thursday is stored (planned ["Needt", "Resale"]) and other Thursdays are unchanged

#### Scenario: Repeat weekly
- **WHEN** the person picks "Resale" for Tuesday with "Repeat every Tuesday"
- **THEN** the rotation maps Tuesday to ["Resale"] and future Tuesdays without stored planned focus show it

#### Scenario: Mark worked
- **WHEN** the person marks "Demesures" as worked for yesterday
- **THEN** yesterday's cell shows Demesures as worked

#### Scenario: Fourth project
- **WHEN** the person tries to add a fourth project
- **THEN** the picker explains the limit of 3 and adds nothing

#### Scenario: Save fails
- **WHEN** a write fails
- **THEN** the previous focus stays shown and a short error is announced

### Requirement: Agent proposals are shown and decided here

A day with an open proposal SHALL show a distinct "proposed" state on its cell. The day panel SHALL show each proposal with the project, the agent's note and who proposed it, and "Accept" and "Dismiss". Accepting SHALL add the project to the day's planned list; dismissing SHALL remove the proposal. A proposal SHALL NOT change what the scheduler does until accepted.

#### Scenario: Proposal on a day
- **WHEN** the daily agent proposed "Demesures" for Friday
- **THEN** Friday's cell shows the proposed state and the panel offers Accept and Dismiss with the agent's note

#### Scenario: Accept
- **WHEN** the person accepts
- **THEN** Friday's planned list contains Demesures and the proposed state is gone

#### Scenario: Dismiss
- **WHEN** the person dismisses
- **THEN** the proposed state is gone and planned is unchanged

### Requirement: Every state is defined

The widget SHALL define and handle these states on phone and on desktop.

#### Scenario: Loading
- **WHEN** the range is loading
- **THEN** the dates render at once with neutral marks and no layout shift when marks arrive

#### Scenario: Empty, no projects
- **WHEN** the person has no non-archived project
- **THEN** the strip shows dates with neutral marks and one line with an action to create a project

#### Scenario: No focus anywhere
- **WHEN** projects exist but no day has focus and there is no rotation
- **THEN** the strip shows neutral marks and the selected day's panel explains in one line that every project is treated equally, with the action to set a focus

#### Scenario: Mixed
- **WHEN** some days are planned by hand, some from the rotation, some worked, some proposed
- **THEN** all show their marks and the source (manual, rotation, agent) is visible only in the selected day's panel, not as extra clutter on every cell

#### Scenario: Project gone or archived
- **WHEN** a day's project is archived or lost to the person
- **THEN** its mark is not shown (the neutral mark if it was the only one) and the panel says the project is not available

#### Scenario: Error
- **WHEN** loading the range fails
- **THEN** the strip keeps its dates, the marks stay neutral and a retry action is offered

#### Scenario: Phone
- **WHEN** the viewport is a phone
- **THEN** the strip fills the width, cells are at least 44 px tall touch targets and the month grid expands in place

#### Scenario: Desktop
- **WHEN** the viewport is desktop
- **THEN** the widget fits the Home column or rail it is placed in, cells are keyboard-focusable with arrow-key movement, and Enter selects

### Requirement: The block is gated until the owner approves the look

The `day_focus` flag SHALL stay off for everyone except accounts it is explicitly enabled for until the owner approves the screenshots (phone and desktop, light and dark, every state above).

#### Scenario: Not approved
- **WHEN** the owner has not approved the screenshots
- **THEN** the flag stays off for all accounts except the ones enabled by hand
