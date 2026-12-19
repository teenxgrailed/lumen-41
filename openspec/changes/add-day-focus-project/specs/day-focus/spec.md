## ADDED Requirements

### Requirement: A day can have one focus project

A person SHALL be able to name at most one focus project for each local date. The date is the person's local date in their time zone. The focus SHALL belong to the person only: other members of a shared workspace SHALL NOT see it. A project SHALL be usable as focus only if the person can see it in a workspace they belong to and it is not archived.

#### Scenario: Set a focus
- **WHEN** the person sets the focus of 2026-12-22 to the project "Needt"
- **THEN** reading 2026-12-22 returns project "Needt" with source `manual`

#### Scenario: Replace a focus
- **WHEN** the person sets the focus of 2026-12-22 to "Resale" while it is "Needt"
- **THEN** reading the date returns "Resale" and there is still one focus for that date

#### Scenario: Clear a focus
- **WHEN** the person clears the focus of 2026-12-22 and no rotation rule covers Mondays
- **THEN** reading the date returns no focus

#### Scenario: Someone else's project
- **WHEN** a person sets a focus to a project in a workspace they do not belong to
- **THEN** the call is refused as not found and nothing is written

#### Scenario: Archived project
- **WHEN** a day's focus project is archived
- **THEN** reads return no focus for that day and the scheduler ignores it
- **AND** un-archiving the project brings the focus back

#### Scenario: Deleted project
- **WHEN** a focus project is deleted
- **THEN** its focus days and rotation rules are gone and no task is changed

### Requirement: A weekly rotation gives the default focus

A person SHALL be able to set a rotation that maps weekdays to projects (for example Monday to Needt, Tuesday to Resale). A date with no stored focus SHALL take the rotation's project for its weekday and report source `rotation`. Rotation values SHALL be resolved when read and not stored per date, so changing the rotation changes every future date without a stored focus at once. Past dates SHALL keep what they showed only through stored rows.

#### Scenario: Rotation fills an empty day
- **WHEN** the rotation maps Tuesday to "Resale" and the person reads Tuesday 2026-12-23 with no stored focus
- **THEN** the answer is "Resale" with source `rotation`

#### Scenario: Explicit focus beats the rotation
- **WHEN** Tuesday is mapped to "Resale" and the person sets 2026-12-23 to "Needt"
- **THEN** that date reads "Needt" with source `manual` and the next Tuesday still reads "Resale"

#### Scenario: Partial rotation update
- **WHEN** the person updates only Friday in the rotation
- **THEN** the other weekdays keep their projects

#### Scenario: Clear a weekday
- **WHEN** the person sets Wednesday to null in the rotation
- **THEN** Wednesdays without a stored focus read no focus

### Requirement: Manual beats agent beats rotation

The source of a stored focus SHALL be `manual` or `agent`. A write from a hub agent connection or a daily agent run SHALL be stored as `agent`; a write from the app, from the person's own token or from a chat AI acting on the person's behalf SHALL be stored as `manual`. An agent write onto a day whose stored focus is `manual` SHALL be refused with the code `manual_focus_protected` and change nothing. A manual write SHALL replace any stored focus.

#### Scenario: Agent cannot overwrite a manual day
- **WHEN** the daily agent sets 2026-12-22 to "Resale" and that date is stored `manual` as "Needt"
- **THEN** the call is refused with `manual_focus_protected` and the date still reads "Needt"

#### Scenario: Agent fills an empty day
- **WHEN** the daily agent sets a date that has no stored focus
- **THEN** it reads back with source `agent`

#### Scenario: Person overrides an agent day
- **WHEN** the person sets a date whose stored focus is `agent`
- **THEN** it becomes `manual`

### Requirement: Day focus is reachable through the API and MCP

Everything the app does with day focus SHALL be available through `GET/PUT /api/day-focus`, `GET/PUT /api/day-focus/rotation` and the MCP tools `needt_day_focus_get` and `needt_day_focus_set`. Reads SHALL need `needt.read` and writes `needt.write`. A read SHALL cover at most 62 days and default to today through today plus 6. Writes SHALL be idempotent. `docs/connector-api.md` SHALL describe all of it.

#### Scenario: Read the week through MCP
- **WHEN** a connection with `needt.read` calls `needt_day_focus_get` with no arguments
- **THEN** it receives seven days starting today, each with its project (id, name, colour, icon) or null, its source or null, and the rotation

#### Scenario: Range too large
- **WHEN** a read asks for 90 days
- **THEN** the call is refused with a validation error naming the 62-day limit

#### Scenario: Missing scope
- **WHEN** a connection with only `needt.read` calls `needt_day_focus_set`
- **THEN** it is refused with an insufficient-scope response naming `needt.write`

#### Scenario: Same write twice
- **WHEN** the same set call is made twice
- **THEN** the second changes nothing and answers success

### Requirement: The feature is behind a per-account flag

Day focus SHALL be available only when the `day_focus` feature flag is on for the account, decided on the server. When it is off, the REST routes SHALL answer 404, the MCP tools SHALL be absent from `tools/list`, the scheduler SHALL ignore focus, and no row SHALL be written. The migration SHALL insert the flag disabled.

#### Scenario: Flag off
- **WHEN** a connection of an account without the flag calls `needt_day_focus_get`
- **THEN** the server answers method-not-found and no row is written

#### Scenario: Turning the flag off keeps data
- **WHEN** the flag is switched off after people set focus days
- **THEN** no row is deleted and turning it on again shows the same days
