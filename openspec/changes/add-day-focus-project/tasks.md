# Tasks

Four PRs. A first; B, C, D after A. D is gated on the owner's ok on screenshots.

## 1. PR A: data, cover image, API, MCP

- [x] 1.1 Prisma models `UserDayFocus` (kinds planned, worked, proposed, dismissed; `position`; unique on user, date, kind, project), `UserDayFocusRule`, `ProjectCover`, and `Project.coverUrl`; one additive migration; `FeatureFlag` row `day_focus` inserted disabled; `DAY_FOCUS` key in `src/lib/feature-flags-keys.ts`.
- [x] 1.2 `src/services/day-focus/`: `resolveDayFocus` (pure: rows + rules + date range + zone to per-date effective planned list with source, plus worked and proposed), `getDayFocus`, `setDayFocus` (replace-set per date and kind, cap 3, no duplicates, project access and archived rules), `setRotation`, proposals (`propose`, `accept`, `dismiss`, caps, lazy cleanup of past and 7-day dismissed rows).
- [x] 1.3 Agent detection: a hub agent connection or daily-agent run is "agent"; its `set` is refused with `agent_proposes_only`; everything else is the person.
- [x] 1.4 Routes `GET/PUT /api/day-focus`, proposals `POST`, accept, dismiss, `GET/PUT /api/day-focus/rotation`, with zod bodies, 62-day cap, `include=counts` (events and open tasks per day).
- [x] 1.5 Cover: `PUT/DELETE/GET /api/projects/[id]/cover` (magic-byte check, 1 MB, JPEG/PNG/WebP, version in `coverUrl`, immutable cache); `coverUrl` in project REST, `needt_get`, `needt_list`; undo support through `actionId`.
- [x] 1.6 MCP: tools `needt_day_focus_get`, `needt_day_focus_set`, `needt_day_focus_propose` in `tools.ts` (or a sibling file registered the same way), gated by the flag, scopes `needt.read` / `needt.write`; `needt_update_project` gains `coverUrl` (https URL or null) through the guarded fetch used by `src/services/pinterest/import.ts` (extract it if it is private there).
- [ ] 1.7 Client-side cover helper: square crop and re-encode before upload (drops camera metadata). Check whether to add a server image library; none in `package.json` on 19.12.2026.
- [x] 1.8 `docs/connector-api.md` sections (focus, proposals, rotation, cover); changelog fragment `changelog.d/day-focus-data.md`.
- [x] 1.9 Tests (service, rules, cover and the MCP kill switch; route-level cases are covered through the service; the shared-workspace gate through the MCP personal-workspace check): resolve table (rows beat rule, rule beats none, DST week, zone change, several projects ordered), caps and duplicates, replace-set idempotence, worked never derived from rotation, agent set refused, proposal caps and replacement, accept into a full day, dismiss memory for 7 days, past proposals removed, archived and deleted project, another person's project refused, shared-workspace member cannot read another's focus, flag off (404 and tools absent), range cap, rotation partial update; cover: wrong magic bytes, 2 MB, replace changes version, clear deletes bytes, no edit rights, private-address and redirect-to-private URLs refused, undo.

## 2. PR B: scheduler

- [x] 2.1 `SlotScorer` and, because the deterministic engine behind `TaskSchedulingService` is what runs in production and does not use `SlotScorer`, a bounded lean in `engine.ts` (see `src/services/scheduling/README.md`): `dayFocus` constructor arg (date key to ordered project ids) and the `dayFocus` factor, weight 1.5, values 1.0 / 0.9 / 0.8 / 0.2 / 0.5 (design decision 3); neutral guard for overdue, due within 2 local days, `hardDeadline`, `atRisk`.
- [x] 2.2 `TimeSlotManager` and `SchedulingService`: load the horizon's planned focus once per run (stored rows else rotation), pass it down like `chronotype`; empty map when the flag is off. Never load worked, proposed or dismissed.
- [x] 2.3 Check and list every other caller (`scoped-replan.ts`, `spread.ts`, `spread-capacity.ts`, `TaskSchedulingService`); inherit or document why not.
- [ ] 2.4 (not done: the draft builder is not changed; the engine lean covers placement) Draft ranking tie-break in `src/lib/needt3/day-plan.ts`.
- [x] 2.5 Tests: focus day prefers its projects' tasks; two projects ordered; off-day task still gets a slot when nothing else fits (never blocked); overdue and near-due task ignores the penalty; `hardDeadline` unchanged; frozen and locked tasks unchanged; unprojected task neutral; worked and proposed ignored; no focus gives identical totals to before; flag off gives identical totals; weight sensitivity fixture (one week, three projects) so the constant is chosen from numbers, not feel.
- [x] 2.6 README note in `src/services/scheduling/README.md`; changelog fragment.

## 3. PR C: Daily agent

- [x] 3.1 `prompt.ts`: steps 2, 4, 6 per design decision 4 (read week focus, place toward planned days, propose only, report `Focus:` line); bump `DAILY_AGENT_PROMPT_VERSION`.
- [ ] 3.2 (not done: the agent calls `needt_day_focus_get` itself, step 2) `needt_daily_agent_start` queue includes the week's focus when the feature is on, so the agent needs no second call; keep the explicit `needt_day_focus_get` step for agents that cannot see queue extras.
- [x] 3.3 `prompt.test.ts`: names `needt_day_focus_get` and `needt_day_focus_propose`, never `needt_day_focus_set`, contains the `Focus:` line, the 7-proposal cap, the version bump.
- [x] 3.4 Run report schema (`src/services/daily-agent/schemas.ts`) accepts `focus`, `weekFocus`, `focusProposals`; the Connections card shows the Focus line if present.
- [ ] 3.5 Merge only after PR A is on prod; the needt-plugin copy of the prompt, if any, is a separate PR that needs the owner's ok.

## 4. PR D: Home widget (design gate)

- [x] 4.1 (owner's ok on the screenshots, 19.12.26, head chat: "все пиздато по скринам") Before any code: design in Needt Design with the owner, in the existing design system, then his ok on screenshots (phone and desktop, light and dark, every state in the spec). "Week ahead" stays as is. No flag-on for everyone without that ok.
- [x] 4.2 `weekByProject` block in `home-blocks.ts`, `HomeBlocksForm` row, query hooks over `GET /api/day-focus`, mutations for set, rotation, accept, dismiss.
- [x] 4.3 Week strip, month expand, day selection, day task list, "Today · N events and M tasks" line, project picker (up to 3, reorder, "Repeat every <weekday>"), planned and worked rows, proposals.
- [x] 4.4 Project mark component: cover image with fallback to colour plus icon or first letter, no broken-image glyph.
- [x] 4.5 States: loading, no projects, no focus anywhere, mixed, archived project, past day (worked, not confirmed, nothing), proposals, error.
- [x] 4.6 Tests: model (pure) for cell labels, planned vs worked selection and counts; DOM tests for tap, expand, picker, proposals, keyboard; visual baselines via the `ci.yml` workflow_dispatch only after the screenshots are approved.
- [ ] 4.7 Check `/api/health` `buildSha` after deploy before anyone writes "on prod".
