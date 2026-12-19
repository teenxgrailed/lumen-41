## Decisions

### 1. Built on the hub recurrence, not a new table

A daily agent is a `HubRecurrence` with `purpose = "daily_agent"` (one per
user and workspace). The occurrence lease (24 h or until the next fire) closes
a missed run as `cancelled` with an `occurrence_expired` event. That is exactly
the "missed" signal health needs. The brief is fixed text from
`prompt.ts` (goal, doneCriteria, context), so the agent gets its instructions
from its inbox as well as from the pasted prompt.

### 2. Routing by skill

`assignee: any`, `requiredSkills: ["needt-daily"]`. The agent's first call is
`needt_agent_register` with `skills: ["needt-daily"]`. The existing inbox ranks
the occurrence first. When several AIs register the skill, the first claim
wins, and the rest see `ALREADY_CLAIMED` and stop.

### 3. Timing

The person picks a local time T (default 07:00). The recurrence fires at
T − 30 min (`FREQ=DAILY;BYHOUR;BYMINUTE`, in the person's time zone). The
platform runs at T, finds the occurrence open, and has until the next fire to
finish. A run before the occurrence opens finds nothing. The prompt then tells
it to call `needt_daily_agent`, which reports `nextRunAt`, and to stop.

### 4. Health (pure function `computeHealth`)

Input: the recurrence and its last 7 occurrences, newest first. Output:
`off | waiting | green | yellow | red` with `lastRunAt` (closedAt of the newest
`done`), the latest report, and a reason.

- off: no recurrence, inactive, or the kill switch is off.
- red: now − (lastRunAt ?? createdAt) > 48 h.
- yellow: the newest closed occurrence is failed or missed, or
  now − lastRunAt > 26 h.
- waiting: no done run yet and none missed.
- green: otherwise.
  Agent `lastSeenAt` is shown next to it, but does not decide health (finding 1).

### 5. Alert

The worker sweep runs `sweepDailyAgentHealth` every five minutes, after
`spawnDueRecurrences`. For yellow or red, the key is `${status}:${occurrenceId}`.
When it differs from `healthAlertKey`, the sweep sends a push and a Telegram
line, then stores the key with a guarded update, so a second worker cannot
send twice. Green clears the key.

### 6. Report

`needt_agent_task_complete` with `result.summary` (what changed, in 3–6
lines), and `data: { promptVersion, tasksReviewed, tasksUpdated, tasksCreated,
memoriesWritten, questions }`. The card shows the latest report. History is
the hub item list (the Agents screen).

### 7. Platforms (19.12.26)

Claude (scheduled tasks / routines): MCP in scheduled runs is documented, so
it is the primary route. ChatGPT Tasks and Gemini scheduled actions are marked
"MCP in scheduled runs not verified". Their steps require a test run first.

## Risks

- A platform may finish "successfully" without calling Needt. Health stays
  yellow, which is the point.
- Free plan open-item limit: one daily item fits. The occurrence still counts.
