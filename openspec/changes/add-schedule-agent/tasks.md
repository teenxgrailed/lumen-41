# Tasks

- [x] 1 Migration: HubRecurrence.purpose, healthAlertKey, healthSince, unique (userId, workspaceId, purpose); flag daily_agent on.
- [x] 2 `src/services/daily-agent/prompt.ts` (version, prompt, platform steps).
- [x] 3 `health.ts` pure computeHealth + tests.
- [x] 4 `service.ts` setup / pause / status; plan exemption and kill switch in recurrences.ts.
- [x] 5 `alerts.ts` sweep + worker wiring + tests (one alert per occurrence).
- [x] 6 MCP tools needt_daily_agent, needt_daily_agent_setup, needt_daily_agent_start; instructions line; tests.
- [x] 7 Routes /api/daily-agent (session) and /api/connect/daily-agent (bearer).
- [ ] 8 Card in Connections → AI (built); screenshots light/dark for owner ok (pending).
- [x] 9 docs/connector-api.md, changelog.d fragment.
- [ ] 10 Live run on the owner's account; yellow check on a test account.
