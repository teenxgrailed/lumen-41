# Tasks

- [ ] 1 Migration: HubRecurrence.purpose, healthAlertKey, unique (userId, workspaceId, purpose); flag daily_agent on.
- [ ] 2 `src/services/daily-agent/prompt.ts` (version, prompt, platform steps).
- [ ] 3 `health.ts` pure computeHealth + tests.
- [ ] 4 `service.ts` setup / pause / status; plan exemption and kill switch in recurrences.ts.
- [ ] 5 `alerts.ts` sweep + worker wiring + tests (one alert per occurrence).
- [ ] 6 MCP tools needt_daily_agent, needt_daily_agent_setup; instructions line; tests.
- [ ] 7 Routes /api/daily-agent (session) and /api/connect/daily-agent (bearer).
- [ ] 8 Card in Connections → AI; screenshots light/dark for owner ok.
- [ ] 9 docs/connector-api.md, changelog.d fragment.
- [ ] 10 Live run on the owner's account; yellow check on a test account.
