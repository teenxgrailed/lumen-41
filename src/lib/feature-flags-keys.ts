/**
 * Feature flag keys. Client-safe: no Prisma, no `crypto`. The evaluation
 * itself (`isFeatureEnabled`) is server-only and lives in `feature-flags.ts`.
 */

/**
 * The v3 paywall's checkout button. Off unless a FeatureFlag row turns it on:
 * payments stay closed until the legal pages are published and the payment
 * provider's review passes. `GET /api/billing` reports it as `checkoutEnabled`.
 */
export const BILLING_CHECKOUT = "billing_checkout";

/**
 * New accounts. Closed unless a FeatureFlag row says `enabled` with
 * `rolloutPercentage` 100: until launch, existing people keep signing in and
 * everybody else is sent to the waitlist at needt.app. Read anonymously by
 * `areSignupsOpen` in `@/lib/auth/signups`, so per-user rollout and overrides
 * do not apply to it.
 */
export const SIGNUPS_OPEN = "signups_open";

/**
 * Chronotype energy curve in auto-scheduling (`/api/energy/profile`). Off
 * unless a FeatureFlag row turns it on; Pro only on top of that. A person's
 * own energy hours always win over the curve.
 */
export const ENERGY_CURVE = "energy_curve";

/**
 * Focus blocking profiles (`/api/blocking/*`, the `needt_blocking` MCP tools).
 * Off unless a FeatureFlag row turns it on; Pro only on top of that.
 */
export const FOCUS_BLOCKING = "focus_blocking";

/**
 * Where a new account starts: the 19-screen `/start` onboarding when on,
 * first-run `/setup` when off. On for everybody at 100% since 15.11.2026
 * (owner decision, migration 20261115181000); the flag stays as an emergency
 * off switch. Per-user rollout and overrides apply (`isFeatureEnabled`). Read
 * for new accounts and by the
 * Today resume guard; people who already finished onboarding are never sent
 * anywhere.
 */
export const ONBOARDING_V3 = "onboarding_v3";

/**
 * The "Welcome" mail for an account made with a mailed code, the same mail a
 * password sign-up gets on confirming. Off until the owner turns it on: it
 * mails people.
 */
export const WELCOME_EMAIL_CODE_SIGNUP = "welcome_email_code_signup";

/**
 * Every flag the code reads, with what it does. The admin API lists these and
 * creates the row on the first write, so a flag with no row yet (default off)
 * can still be turned on from `/api/admin/feature-flags/[key]`.
 */
/**
 * App-provisioned sandbox accounts (docs/sandbox-accounts.md): the reviewer
 * account from `SANDBOX_REVIEWER_EMAIL` / `SANDBOX_REVIEWER_PASSWORD` and its
 * nightly reset. Off unless a FeatureFlag row turns it on for everybody (read
 * with `isFeatureEnabledForEveryone`). The lockdown of an account that is
 * already a sandbox never depends on this flag.
 */
export const SANDBOX_ACCOUNTS = "sandbox_accounts";

/**
 * The agent hub: handoffs and notes between agents (`needt_agent_*` and
 * `needt_memory_*` MCP tools, `/api/connect/agent-hub/*`, the Agents screen).
 * On for everybody since migration 20261103200000_agent_hub_for_everyone. A
 * per-user override (`scripts/admin/set-flag-override.cjs` or the admin
 * feature-flags API) can still switch it off for one account; never
 * hard-code an account.
 */
export const AGENT_HUB = "agent_hub";

/**
 * Apple In-App Purchase (StoreKit 2) for the iOS and Mac App Store apps:
 * `/api/billing/apple/*` (docs/billing/apple-iap.md). Off unless a FeatureFlag
 * row turns it on; per-user rollout and overrides apply to the account-token
 * and transactions routes. App Store Server Notifications are always verified
 * and recorded, so a purchase made while the flag was on is never lost.
 */
export const APPLE_IAP = "apple_iap";

/**
 * QUIT habits and habit presence: `Habit.kind = QUIT`, `HabitEvent`, the events
 * and quit-summary routes, the MCP tools and the habit reminders. Off for
 * everybody; Pro only on top of the flag (`quitHabitsEnabled`).
 */
export const HABITS_QUIT = "habits_quit";

/**
 * Needt AI on the person's own ChatGPT plan (Sign in with ChatGPT plan usage,
 * `/api/ai/chatgpt-plan`, the `provider=chatgpt_plan` param of `/api/ai/chat`).
 * Off for everybody. Even with the flag on, the feature stays invisible until
 * the deployment has `OPENAI_SIWC_CLIENT_ID`: OpenAI approves hosted paid apps
 * one by one, so no client id means no feature.
 */
export const AI_CHATGPT_PLAN = "ai_chatgpt_plan";

/**
 * The first replan, in the first two minutes: a new account's sample day gets
 * one demo meeting on top of one demo task, and Today offers to replan it
 * (preview, then Keep). On at 100% for new accounts from the
 * `20261115120000_first_replan_onboarding_for_new_accounts` migration (owner
 * decision 15.11.2026); per-user rollout and overrides still apply
 * (`isFeatureEnabled`). Reads and seeds only for accounts the flag is on for,
 * so turning it off hides the card and stops new demos.
 *
 * //todo: the rollout ends 30.11.2026, but a flag has no end date (a row is
 * on, off or a percentage). Until the flag system can expire a flag, turn it
 * off by hand from the admin feature-flag API on 01.12.2026.
 */
export const FIRST_REPLAN_ONBOARDING = "first_replan_onboarding";

/**
 * Needt Budget as a place in the sidebar and the phone menu (`/budget`, a
 * frame on budget.needt.app; openspec `add-budget-module`). Off for everybody;
 * Free sees a locked row and a promo, Pro sees Budget.
 */
export const BUDGET_MODULE = "budget_module";

/**
 * Needt Pro opens Needt Budget: the `needt_plan` claim ("pro" | "free") in the
 * id_token and userinfo Needt gives Budget, which Budget maps to its own
 * access. Off for everybody until the owner decides the tariff; without it
 * the claim is not sent and Budget keeps its own billing.
 */
export const BUDGET_PRO_ACCESS = "budget_pro_access";

/**
 * The Habits and Goals card screens: today's habits as a stack of cards you
 * swipe done, a month grid under it, and goals as cards with their next step
 * and a risk hint. Read on the server (the Habits and Goals pages); off or
 * unreadable means the existing screens, unchanged.
 */
export const HABITS_CARDS_V1 = "habits_cards_v1";

/**
 * The 20:00 habit push ("3 habits left today"), sent in the person's own time
 * zone only when habits are still open. Off for everybody until a FeatureFlag
 * row turns it on; with it off the worker does no work for it.
 */
export const HABIT_EVENING_PUSH = "habit_evening_push";

/**
 * Projects drawn as frosted folders with the next tasks sticking out
 * (`Folder`, `ProjectFolders`). Read on the server in `/projects` and passed
 * down; an unreadable flag is off, so the old project cards stay.
 */
export const FOLDERS_V1 = "folders_v1";

/**
 * The Roadmap: a vertical timeline of stages (milestones of one project, the
 * projects, or the goals), with the Roadmap sidebar item, the project's
 * Roadmap tab and the `needt_roadmap_*` MCP tools. Off for everybody until a
 * FeatureFlag row (or a per-account override) turns it on; off or unreadable
 * means the sidebar item is absent and the project keeps its metro map.
 */
export const PROJECT_ROADMAP = "project_roadmap";

/**
 * Home ("Today") in three blocks: one Now card, the day list, overdue as one
 * row, and the right rail in the project-card frame. On at 100% for every
 * account since 15.11.2026 (migration 20261115160000_home_v2_for_everyone);
 * with it off the previous Home renders unchanged, so rollback is one switch.
 */
export const HOME_V2 = "home_v2";

/**
 * The Daily agent status screen at the top of Agents → Agents: health, the
 * latest report with its questions, and the run history. Read on the server
 * (the Agents page) and passed down; off or unreadable means no panel, and the
 * Connections card stays as it is. Off for everybody until a FeatureFlag row
 * (or a per-account override) turns it on.
 */
export const DAILY_AGENT_SCREEN = "daily_agent_screen";

/**
 * The day plan (openspec finish-today-daily-planner): a limited plan of the
 * day, the evening review and Someday. The kill switch of the whole system, on
 * at 100% for every account from the first deploy (migration
 * 20261119120100_day_plan_for_everyone). Off stops the plan touches, the
 * Someday sweep and the scheduler's plan guard; no plan row is deleted.
 */
export const DAY_PLAN = "day_plan";

/**
 * Always easy start (openspec always-easy-start): an easy first step on every
 * new task, smaller stuck tasks, eased overloaded days. On at 100% for every
 * account (migration 20261122215100_always_easy_start_on); it stays a kill
 * switch. Off stops all three rules; nothing already written is touched.
 */
export const ALWAYS_EASY_START = "always_easy_start";

/**
 * Idea cards (openspec idea-cards): optional ideas offered between tasks, and
 * tasks that are really ideas moved to Ideas. On at 100% for every account
 * (migration 20261123000100_idea_cards_on); it stays a kill switch. Off stops
 * the cards and the idea sweep; stored ideas stay readable through the API.
 */
export const IDEA_CARDS = "idea_cards";

/**
 * The nightly Someday sweep. Ships OFF with no data migration: run on existing
 * data it would be the one-time launch migration (PR E) without the owner's
 * yes. Only the launch migration turns it on. The job is registered and does
 * nothing while this is off.
 */
export const SOMEDAY_SWEEP = "someday_sweep";

/**
 * The two daily day-plan touches and the morning digest skip. On at 100% for
 * every account with the phone day plan screen (migration
 * 20261120120000_day_plan_touches_on); it stays a kill switch.
 */
export const DAY_PLAN_TOUCHES = "day_plan_touches";

/**
 * Planning everybody again once an hour, in the worker, with Undo. Ships OFF
 * with no row: it moves people's tasks. The job is registered and does nothing
 * while this is off.
 */
export const AUTO_RESCHEDULE = "auto_reschedule";

/**
 * Kill switch for hiding AI-created pages and memory (owner decision,
 * 19.12.26). Unlike the other flags it is OFF in normal operation: with no row,
 * AI-created pages are hidden from people's lists unless the person turned on
 * "Show AI notes and memory". Turning this ON (admin feature-flags API, 100%, or
 * a per-account override) shows every AI-created page again for that account,
 * with no deploy. Agents and the API are never affected either way.
 */
export const AI_NOTES_VISIBLE = "ai_notes_visible";

/**
 * The shared Needt Telegram bot (docs/channels): linking, commands and the
 * daily messages in Telegram. On at 100% for everybody from the first deploy
 * (migration 20261219120000_telegram_bot_on); it stays a kill switch. Off: the
 * webhook ignores updates, no code is handed out and no daily message goes to
 * a messenger; links stay stored.
 */
export const TELEGRAM_BOT = "telegram_bot";

/**
 * Workspaces: decides whether a call is scoped to a workspace or to the person
 * (an access gate, so never cached). `WORKSPACES_FEATURE_FLAG` in
 * workspace-auth is this same constant.
 */
export const WORKSPACES = "workspaces";

/**
 * Day focus (openspec add-day-focus-project): planned and worked projects per
 * day, the "Week by project" Home widget, the scheduler's soft lean toward the
 * day's planned projects and the Daily agent's proposals. Off until the owner
 * turns it on (migration 20261219200000_day_focus inserts the row disabled;
 * per-account overrides turn it on by hand). Off: the REST routes answer 404,
 * the three `needt_day_focus_*` tools do not exist, the scheduler ignores focus
 * and the widget is not offered. No row is deleted.
 */
export const DAY_FOCUS = "day_focus";

/**
 * What's new pop-ups v2: twelve feature pop-ups with their pictures, the
 * notification card and "Remind me" menu, and the What's new block in
 * Settings, Notifications. Off until the owner turns it on after the
 * screenshots; per-user override for testing.
 */
export const WHATS_NEW_V2 = "whats_new_v2";

/**
 * The one service mail that a trial is ending, three days before
 * (`src/services/trials/trial-end-notice.ts`). On for everybody since
 * 31.12.2026 (owner decision); turning it off stops the mail at once.
 * Separate from `email_program` and from the older sales mails.
 */
export const TRIAL_END_NOTICE = "trial_end_notice";

/**
 * The one-tap personal time presets (Lunch, Break, Walk, Dinner, Gym, Party,
 * Rest): their rows in the Create and New menus, the chips under the calendar
 * card, "Keep time for you" on Home and the phone's day. Hidden for everybody
 * (owner decision, 19.12.26: nobody uses them), so it is OFF in normal
 * operation. Turning it ON (admin feature-flags API, 100%, or a per-account
 * override) shows them again with no deploy. Personal time itself, its API and
 * the `needt_*_personal_time` MCP tools never depend on it.
 */
export const PERSONAL_PRESETS_VISIBLE = "personal_presets_visible";

/**
 * "Connect your AI" offered once after onboarding (`/start/ai`): right away,
 * or after the calendar step when one was picked. On for everybody since
 * 01.01.2027; a kill switch. Off: onboarding ends as before.
 */
export const CONNECT_AI_OFFER = "connect_ai_offer";

/**
 * The plans screen of onboarding draws "Continue without a subscription" as a
 * button the size of the main one instead of a small link. On for everybody
 * since 01.01.2027; a kill switch.
 */
export const ONBOARDING_FREE_EXIT = "onboarding_free_exit";

/**
 * Home in the evening: with nothing open today, "Nothing open" gives way to
 * the first task of tomorrow. On for everybody since 01.01.2027; a kill switch.
 */
export const HOME_EVENING_TOMORROW = "home_evening_tomorrow";

/**
 * A habit holds its place in the plan (`src/services/habits/slots.ts`): its
 * coming seven days are tasks, fixed at the habit's own time or placed by the
 * scheduler on that day, and a worker job keeps them going. Off until the owner
 * turns it on. Off: no task is made for a habit outside the setup's first week,
 * and the job only closes days that are over from when it was on.
 */
export const HABIT_SLOTS = "habit_slots";

/**
 * Flags whose reads may be served from the 30 s in-process cache
 * (`isFeatureEnabled`): plain rollout flags where a lag of 30 s is harmless.
 * It is an allowlist: a flag that is not listed here is read from the database
 * every time, so a flag nobody classified is never cached. When in doubt, leave
 * a flag out. A kill switch, a per-account override that gates access, a
 * payment or onboarding flag never belongs here.
 *
 * Note: the BullMQ worker is a separate process. The admin PATCH clears the
 * cache of the web process that served it, not the worker's, so a cached flag
 * can lag up to 30 s there.
 */
export const CACHEABLE_FLAGS: ReadonlySet<string> = new Set([
  HABITS_QUIT,
  ENERGY_CURVE,
  FOCUS_BLOCKING,
  HABITS_CARDS_V1,
  FOLDERS_V1,
  BUDGET_MODULE,
  DAILY_AGENT_SCREEN,
]);

/**
 * Every other known flag, listed on purpose: read fresh on each call. Kill
 * switches (day plan, easy start, idea cards, the day-plan touches), the
 * agent hub (a per-account override gates access), payments, onboarding, signups,
 * the sandbox, the pushes and the trial mail. A known flag must be in exactly one of
 * `CACHEABLE_FLAGS` and this list (a test checks it).
 */
export const UNCACHED_FLAGS: ReadonlySet<string> = new Set([
  WORKSPACES,
  BILLING_CHECKOUT,
  SIGNUPS_OPEN,
  WELCOME_EMAIL_CODE_SIGNUP,
  ONBOARDING_V3,
  SANDBOX_ACCOUNTS,
  APPLE_IAP,
  AGENT_HUB,
  AI_CHATGPT_PLAN,
  FIRST_REPLAN_ONBOARDING,
  HABIT_EVENING_PUSH,
  HOME_V2,
  BUDGET_PRO_ACCESS,
  DAY_PLAN,
  ALWAYS_EASY_START,
  IDEA_CARDS,
  SOMEDAY_SWEEP,
  DAY_PLAN_TOUCHES,
  AUTO_RESCHEDULE,
  AI_NOTES_VISIBLE,
  DAY_FOCUS,
  WHATS_NEW_V2,
  TRIAL_END_NOTICE,
  PERSONAL_PRESETS_VISIBLE,
  PROJECT_ROADMAP,
  CONNECT_AI_OFFER,
  ONBOARDING_FREE_EXIT,
  HOME_EVENING_TOMORROW,
  HABIT_SLOTS,
]);

export const KNOWN_FEATURE_FLAGS: Readonly<Record<string, string>> = {
  [WORKSPACES]:
    "Workspaces: shared and personal workspaces instead of one account scope.",
  [BILLING_CHECKOUT]: "The paywall's checkout button.",
  [SIGNUPS_OPEN]: "New accounts (needs 100% rollout; no per-user overrides).",
  [WELCOME_EMAIL_CODE_SIGNUP]:
    "Welcome mail for accounts made with a mailed code (off until the owner turns it on).",
  [ENERGY_CURVE]: "Chronotype energy curve in auto-scheduling (Pro).",
  [FOCUS_BLOCKING]: "Focus blocking profiles (Pro).",
  [ONBOARDING_V3]: "New accounts start in /start instead of /setup.",
  [SANDBOX_ACCOUNTS]:
    "Reviewer sandbox account from env, reset nightly (needs 100% rollout).",
  [APPLE_IAP]: "Apple In-App Purchase in the iOS / Mac App Store apps.",
  [AGENT_HUB]:
    "Agent hub: handoffs and notes between agents (per-user override).",
  [HABITS_QUIT]: "QUIT habits and habit presence (Pro).",
  [AI_CHATGPT_PLAN]:
    "Needt AI on the person's own ChatGPT plan (needs OPENAI_SIWC_CLIENT_ID).",
  [FIRST_REPLAN_ONBOARDING]:
    "Demo meeting on a new account's Today, with a first replan and Keep.",
  [BUDGET_MODULE]: "Needt Budget as a place in the sidebar (frame).",
  [HABITS_CARDS_V1]: "Habit card stack, month grid and goal cards.",
  [HABIT_EVENING_PUSH]: "20:00 push with the habits still open today.",
  [HOME_V2]:
    "Home in three blocks: Now card, day list, overdue row, framed rail.",
  [BUDGET_PRO_ACCESS]:
    "Send needt_plan to Needt Budget, so Needt Pro opens Budget (owner's yes).",
  [FOLDERS_V1]: "Projects as folders with the next tasks sticking out.",
  [DAILY_AGENT_SCREEN]:
    "Daily agent status screen at the top of Agents: health, latest report, questions, run history.",
  [DAY_PLAN]:
    "Day plan kill switch: plan touches, Someday sweep and scheduler plan guard (on for everyone).",
  [ALWAYS_EASY_START]:
    "Always easy start kill switch: entry on new tasks, smaller stuck tasks, eased overloaded days (on for everyone).",
  [IDEA_CARDS]:
    "Idea cards kill switch: ideas offered between tasks and the sweep that moves optional tasks to Ideas (on for everyone).",
  [SOMEDAY_SWEEP]:
    "Nightly Someday sweep (off until the launch migration; per-user override for testing).",
  [AUTO_RESCHEDULE]:
    "Plans everybody's tasks again once an hour, with Undo (off; run the reschedule preview first; per-user override).",
  [DAY_PLAN_TOUCHES]:
    "Morning and evening day-plan pushes, and the morning digest skip (off until the day plan screen ships).",
  [DAY_FOCUS]:
    "Day focus: planned and worked projects per day, Week by project widget, scheduler lean, agent proposals (off until the owner's ok; per-user override).",
  [PROJECT_ROADMAP]:
    "Roadmap: stage timeline (project, projects, goals), sidebar item, project tab and needt_roadmap_* tools (off until the owner turns it on).",
  [TRIAL_END_NOTICE]:
    "Mails each person once, 3 days before their trial ends: the date, then Free, nothing charged (on for everybody; kill switch).",
  [CONNECT_AI_OFFER]:
    "Offer to connect your AI once after onboarding, and no starter-game card for the first week (on for everybody; kill switch).",
  [ONBOARDING_FREE_EXIT]:
    "Onboarding plans screen: the way on without a subscription is a full button (on for everybody; kill switch).",
  [HOME_EVENING_TOMORROW]:
    "Home after 18:00 with nothing open today shows the first task of tomorrow (on for everybody; kill switch).",
  [HABIT_SLOTS]:
    "A habit holds its place in the plan, seven days ahead: at its own time, or where the scheduler finds room that day (off until the owner turns it on; per-user override for testing).",
  [WHATS_NEW_V2]:
    "What's new pop-ups v2: feature pop-ups, notification card, Remind me menu and the What's new settings block (off until the owner turns it on).",
  [PERSONAL_PRESETS_VISIBLE]:
    "Off normally: on shows the one-tap personal time presets (Lunch, Break, Walk, Dinner, Gym, Party, Rest) in menus, chips and Home again.",
  [AI_NOTES_VISIBLE]:
    "Kill switch, off normally: on shows AI-created pages in everybody's lists again (they are hidden unless the person turns on Show AI notes and memory).",
};

export const isKnownFeatureFlag = (key: string): boolean =>
  Object.prototype.hasOwnProperty.call(KNOWN_FEATURE_FLAGS, key);

/**
 * Kill switch for the daily agent (openspec add-schedule-agent): the person's
 * own AI visits Needt on a schedule through the connector. On for everybody
 * from migration 20261219120000_daily_agent; turning it off hides the
 * Connections card and the `needt_daily_agent*` tools and stops new daily
 * occurrences. Not cached, like other kill switches.
 */
export const DAILY_AGENT = "daily_agent";
