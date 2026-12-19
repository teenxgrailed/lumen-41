## ADDED Requirements

### Requirement: A day can have several focus projects, planned and worked

A person SHALL be able to name an ordered list of up to 3 focus projects for each local date and kind. The kinds are `planned` (what the person intends to work on) and `worked` (what the person says they actually worked on). The first project is the day's main one. The date is the person's local date in their time zone. Focus SHALL belong to the person only: other members of a shared workspace SHALL NOT see it. A project SHALL be usable as focus only if the person can see it in a workspace they belong to and it is not archived.

#### Scenario: Plan two projects
- **WHEN** the person sets the planned focus of 2026-12-22 to ["Needt", "Resale"]
- **THEN** reading the date returns Needt then Resale as planned, with source `manual`

#### Scenario: Replace the list
- **WHEN** the person sets the planned focus of 2026-12-22 to ["Resale"] while it is ["Needt", "Resale"]
- **THEN** the date reads ["Resale"] and nothing else remains

#### Scenario: Reorder
- **WHEN** the person sets ["Resale", "Needt"] while it is ["Needt", "Resale"]
- **THEN** Resale is the main project and the same call twice changes nothing more

#### Scenario: Too many
- **WHEN** a set call lists 4 projects or the same project twice
- **THEN** it is refused with a validation error and nothing is written

#### Scenario: Mark what was worked on
- **WHEN** the person sets the worked focus of yesterday to ["Demesures"] while the planned focus was ["Needt"]
- **THEN** yesterday reads planned ["Needt"] and worked ["Demesures"] side by side

#### Scenario: Clear a list
- **WHEN** the person sets an empty list for a date and kind
- **THEN** that kind is empty for the date

#### Scenario: Someone else's project
- **WHEN** a person sets a focus to a project in a workspace they do not belong to
- **THEN** the call is refused as not found and nothing is written

#### Scenario: Archived project
- **WHEN** a focus project is archived
- **THEN** reads show no mark for it, the scheduler ignores it, and un-archiving brings it back

#### Scenario: Deleted project
- **WHEN** a focus project is deleted
- **THEN** its focus rows and rotation rules are gone and no task is changed

### Requirement: A weekly rotation gives the default planned focus

A person SHALL be able to set a rotation that maps weekdays to ordered projects (for example Monday to Needt, Tuesday to Resale and Needt). A date with no stored `planned` rows SHALL take the rotation's projects for its weekday and report source `rotation`. Rotation values SHALL be resolved when read and not stored per date, so changing the rotation changes every future date without stored planned rows at once. Rotation SHALL NOT produce `worked` focus.

#### Scenario: Rotation fills an empty day
- **WHEN** the rotation maps Tuesday to ["Resale"] and the person reads Tuesday 2026-12-23 with no stored planned focus
- **THEN** the answer is planned ["Resale"] with source `rotation`

#### Scenario: Explicit plan beats the rotation
- **WHEN** Tuesday is mapped to ["Resale"] and the person sets the planned focus of 2026-12-23 to ["Needt"]
- **THEN** that date reads ["Needt"] with source `manual` and the next Tuesday still reads ["Resale"]

#### Scenario: Partial rotation update
- **WHEN** the person updates only Friday in the rotation
- **THEN** the other weekdays keep their projects

#### Scenario: Clear a weekday
- **WHEN** the person sets an empty list for Wednesday in the rotation
- **THEN** Wednesdays without stored planned focus read no focus

### Requirement: Agents can only propose

A write from a hub agent connection or a daily agent run SHALL be limited to proposals. Its `needt_day_focus_set` calls SHALL be refused with the code `agent_proposes_only` and change nothing. A proposal is a row of kind `proposed` with a date, a project and an optional note of at most 200 characters. A proposal SHALL NOT be read by the scheduler, SHALL NOT appear as planned or worked, and SHALL NOT change any task. At most 3 open proposals per date and 14 per person SHALL exist; a new one beyond that replaces the oldest from the same agent. A project already planned for that date SHALL NOT be proposed again, and proposals for dates before today SHALL be removed.

#### Scenario: Agent proposes
- **WHEN** the daily agent proposes "Demesures" for Friday with the note "6 tasks due next week"
- **THEN** Friday reads proposed ["Demesures"] with that note and planned is unchanged

#### Scenario: Agent tries to set
- **WHEN** a hub agent calls `needt_day_focus_set` for any date
- **THEN** it is refused with `agent_proposes_only` and nothing is written

#### Scenario: Accept
- **WHEN** the person accepts the proposal
- **THEN** the project is appended to Friday's planned list as `manual` (up to the cap of 3) and the proposal is gone

#### Scenario: Accept with a full day
- **WHEN** the person accepts a proposal for a date that already has 3 planned projects
- **THEN** the accept is refused with a message naming the cap and the proposal stays

#### Scenario: Dismiss
- **WHEN** the person dismisses a proposal
- **THEN** it disappears from the day and no agent can propose the same project for the same date again within 7 days

#### Scenario: Person's own AI
- **WHEN** a chat AI acting on the person's word (not a hub agent) calls `needt_day_focus_set`
- **THEN** the write is accepted as `manual`

### Requirement: Day focus is reachable through the API and MCP

Everything the app does with day focus SHALL be available through `GET/PUT /api/day-focus`, the proposal routes, `GET/PUT /api/day-focus/rotation` and the MCP tools `needt_day_focus_get`, `needt_day_focus_set` and `needt_day_focus_propose`. Reads SHALL need `needt.read` and writes `needt.write`. A read SHALL cover at most 62 days and default to today through today plus 6. Set calls SHALL be idempotent. `docs/connector-api.md` SHALL describe all of it.

#### Scenario: Read the week through MCP
- **WHEN** a connection with `needt.read` calls `needt_day_focus_get` with no arguments
- **THEN** it receives seven days starting today, each with planned (with source), worked and proposed lists, each project carrying id, name, colour, icon and `coverUrl`, and the rotation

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

Day focus SHALL be available only when the `day_focus` feature flag is on for the account, decided on the server. When it is off, the day focus REST routes SHALL answer 404, the three MCP tools SHALL be absent from `tools/list`, the scheduler SHALL ignore focus, and no focus row SHALL be written. The migration SHALL insert the flag disabled.

#### Scenario: Flag off
- **WHEN** a connection of an account without the flag calls `needt_day_focus_get`
- **THEN** the server answers method-not-found and no row is written

#### Scenario: Turning the flag off keeps data
- **WHEN** the flag is switched off after people set focus days
- **THEN** no row is deleted and turning it on again shows the same days
