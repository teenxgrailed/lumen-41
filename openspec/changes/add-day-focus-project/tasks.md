# Tasks

Four PRs. A first; B, C, D after A. D is gated on the owner's ok on screenshots.

## 1. PR A: data, API, MCP

- [ ] 1.1 Prisma models `UserDayFocus`, `UserDayFocusRule` (design decision 1); one additive migration; `FeatureFlag` row `day_focus` inserted disabled; `DAY_FOCUS` key in `src/lib/feature-flags-keys.ts`.
- [ ] 1.2 `src/services/day-focus/`: `resolveDayFocus` (pure: rows + rules + date range + zone to per-date effective focus with source), `getDayFocus`, `setDayFocus` (precedence manual > agent > rotation, `manual_focus_protected`), `setRotation`, project access and archived-project rules.
- [ ] 1.3 Routes `GET/PUT /api/day-focus`, `GET/PUT /api/day-focus/rotation` with zod bodies, 62-day cap, `include=counts` (events and open tasks per day).
- [ ] 1.4 MCP tools `needt_day_focus_get`, `needt_day_focus_set` in `tools.ts` (or a sibling file registered the same way), gated by the flag, scopes `needt.read` / `needt.write`; source from caller kind.
- [ ] 1.5 `docs/connector-api.md` section; changelog fragment `changelog.d/day-focus-data.md`.
- [ ] 1.6 Tests: resolve table (row beats rule, rule beats none, DST week, zone change), precedence, archived and deleted project, other person's project refused, shared-workspace member cannot read another's focus, flag off answers not-found and tools absent, range cap, idempotent set, rotation partial update.

## 2. PR B: scheduler

- [ ] 2.1 `SlotScorer`: `dayFocus` constructor arg and the `dayFocus` factor, weight 1.5 (design decision 3); neutral guard for overdue, due within 2 local days, `hardDeadline`, `atRisk`.
- [ ] 2.2 `TimeSlotManager` and `SchedulingService`: load the horizon's focus once per run, pass it down like `chronotype`; empty map when the flag is off.
- [ ] 2.3 Check and list every other caller (`scoped-replan.ts`, `spread.ts`, `spread-capacity.ts`, `TaskSchedulingService`); inherit or document why not.
- [ ] 2.4 Draft ranking tie-break in `src/lib/needt3/day-plan.ts`.
- [ ] 2.5 Tests: focus day prefers its project's tasks; off-day task still gets a slot when nothing else fits (never blocked); overdue and near-due task ignores the penalty; `hardDeadline` unchanged; frozen and locked tasks unchanged; unprojected task neutral; no focus anywhere gives identical totals to before; flag off gives identical totals; weight sensitivity fixture (one week, three projects) so the constant is chosen from numbers, not feel.
- [ ] 2.6 README note in `src/services/scheduling/README.md`; changelog fragment.

## 3. PR C: Daily agent

- [ ] 3.1 `prompt.ts`: steps 2, 4, 6 per design decision 4; bump `DAILY_AGENT_PROMPT_VERSION`.
- [ ] 3.2 `needt_daily_agent_start` queue (or the prompt's own call) includes the week's focus so the agent does not need a second call when the tool is available; keep the explicit `needt_day_focus_get` step for agents that cannot see queue extras.
- [ ] 3.3 `prompt.test.ts`: names `needt_day_focus_get` and `needt_day_focus_set`, contains the `Focus:` line, the 7-write cap, the manual-day rule; version bumped.
- [ ] 3.4 Run report schema (`src/services/daily-agent/schemas.ts`) accepts `focus` and `weekFocus`; the Connections card shows the Focus line if present.
- [ ] 3.5 Merge only after PR A is on prod; the needt-plugin copy of the prompt, if any, is a separate PR that needs the owner's ok.

## 4. PR D: Home widget (design gate)

- [ ] 4.1 Before any code: design in Needt Design with the owner, in the existing design system, then his ok on screenshots (phone and desktop, light and dark, every state in the spec). No flag-on for everyone without that ok.
- [ ] 4.2 `weekByProject` block in `home-blocks.ts`, `HomeBlocksForm` row, query hook over `GET /api/day-focus`.
- [ ] 4.3 Week strip, month expand, day selection, day task list, "Today · N events and M tasks" line, focus picker with "repeat every <weekday>".
- [ ] 4.4 States: loading, no projects, no focus anywhere, mixed, archived project, past day, error.
- [ ] 4.5 Tests: model (pure) for cell labels and counts; DOM tests for tap, expand, picker, keyboard; visual baselines via the `ci.yml` workflow_dispatch only after the screenshots are approved.
- [ ] 4.6 Check `/api/health` `buildSha` after deploy before anyone writes "on prod".
