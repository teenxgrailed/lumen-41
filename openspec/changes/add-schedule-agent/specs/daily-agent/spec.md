## ADDED Requirements

### Requirement: Daily agent setup

The person SHALL be able to set up one daily agent per workspace, from Connections → AI or through the MCP tool `needt_daily_agent_setup`, on any plan, choosing a local time and a model preference.

#### Scenario: Setup opens a daily recurrence

- **WHEN** the person sets up the daily agent for 07:00 in Europe/Zurich
- **THEN** one hub recurrence with purpose daily_agent fires daily at 06:30 local, assigned to any agent with skill needt-daily

#### Scenario: Setup again changes the time

- **WHEN** a daily agent exists and setup runs with 08:00
- **THEN** the same recurrence moves to 07:30 and no second one is created

### Requirement: Run start

An agent SHALL start a run with one call, `needt_daily_agent_start` (REST `POST /api/connect/daily-agent/start`), that works from a connection already registered for other work.

#### Scenario: Start claims the open run

- **WHEN** a run is open and an agent with skills ["research"] calls start
- **THEN** its skills become ["research", "needt-daily"], its name and kind stay, the run is claimed for it, and the queue is returned

#### Scenario: Nothing to start

- **WHEN** no run is open
- **THEN** start answers no_run_open with the next run time and claims nothing

### Requirement: Health mark

Needt SHALL show the daily agent's health from its own occurrences: green, yellow, red, waiting or off.

#### Scenario: Missed run is yellow

- **WHEN** the latest occurrence was closed as missed and the last done run is under 48 h old
- **THEN** health is yellow

#### Scenario: No run for two days is red

- **WHEN** no occurrence was completed as done for more than 48 h
- **THEN** health is red

### Requirement: Alert on yellow or red

Needt SHALL send the owner one push (and a Telegram line when linked) per occurrence that turns health yellow or red.

#### Scenario: Only one alert per missed run

- **WHEN** two sweeps see the same missed occurrence
- **THEN** exactly one alert is sent

### Requirement: Versioned prompt

The agent prompt SHALL be one versioned text in the repository, forbid sending messages, paying and deleting without the person's yes, and be copyable in one click.

#### Scenario: Prompt version in the report

- **WHEN** an agent completes a run following the prompt
- **THEN** the report's data carries the prompt version

### Requirement: Kill switch

The `daily_agent` flag SHALL hide the card, refuse the tools and stop new occurrences when turned off.

#### Scenario: Switch off

- **WHEN** the flag is off
- **THEN** the daily agent tools and routes answer that it is switched off, the card is hidden, and due daily occurrences are skipped
