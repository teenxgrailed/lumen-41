# Tasks

- [x] **B1 - Flag, route and helpers**: `budget_module`, `budgetModuleEnabled`, `GET /api/budget/nav`, pure `budgetNavItem` / `budgetView` with tests.
- [x] **B2 - Navigation**: desktop sidebar row, phone menu row (locked on Free), Settings → General switch.
- [x] **B3 - Screen**: promo (Free, Pro first visit, 10 s, Open), frame with theme, account-stored seen flag, CSP `frame-src`.
- [x] **B4 - Budget embed mode** (budget-tracker, Needt-budget chat): frame-ancestors, `embed=1`, theme, SSO start in embed. Live header checked 2026-12-24: `frame-ancestors 'self' https://use.needt.app`.
- [x] **B5 - Owner decision**: does Needt Pro grant Budget access. Yes: flag `budget_pro_access` ("owner's yes") is on for everyone.
- [x] **B6 - Rollout** (`budget_module` at 100% in production, read 2026-12-24): per-user override for the owner, check on production, then wider; add the changelog fragment with the rollout, not before.
